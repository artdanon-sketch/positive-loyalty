import { Injectable, Logger } from '@nestjs/common'
import { RECEIPT_REF_TYPES } from '@positive/contracts'
import type { ProgramConfig, Tier } from '@positive/contracts'

import type { Prisma } from '../generated/prisma/client'
import { giftKey, readGiftAttempts } from './first-purchase-gifts'
import { IdempotencyKeyReusedError } from './ledger.errors'
import { LedgerService } from './ledger.service'
import { PrismaService } from './prisma.service'
import { membershipPoints, welcomeTakenInNetwork } from './points-network'
import { VOID_GIFT_KEY_PREFIX } from './points-notice'
import { ReferralCashService } from './referral-cash.service'
import { REFERRAL_REWARD_KEY_PREFIX, referralRewardKey } from './referral-shares'
import { checkRates, needsReferrals, resolveTier } from './tiers'
import { welcomeAwaiting } from './welcome-offer'
import type { CheckRates } from './tiers'

/**
 * Правила участия поверх журнала: статус гостя, приветственные баллы и награда
 * за приглашённого друга. docs/01, раздел 4.3 · docs/11, У3 и У6.
 *
 * Одна точка для кассы, вебхука и ручной правки: статус и ставки считаются
 * одинаково, откуда бы ни пришёл чек. Решения — в tiers.ts; здесь только
 * чтение участия и запись.
 *
 * РЕКОМЕНДАЦИЯ ЗАСЧИТЫВАЕТСЯ ПОКУПКОЙ. Условие статуса «привёл друзей» считает
 * только друзей, у которых уже есть визит: пригласить можно кого угодно, а привести —
 * только того, кто пришёл и заплатил. Иначе статус набирался бы регистрациями
 * без единой покупки (docs/05, раздел 6.2).
 */

type Tx = Prisma.TransactionClient

/** Что правилам нужно знать об участии. */
export const MEMBERSHIP_RULES_SELECT = {
  id: true,
  tierId: true,
  tierManual: true,
  spentTotal: true,
  visitsTotal: true,
  isControlGroup: true,
  referredById: true,
} as const

export interface MembershipSnapshot {
  readonly id: string
  readonly tierId: string | null
  readonly tierManual: boolean
  readonly spentTotal: number
  readonly visitsTotal: number
  readonly isControlGroup: boolean
}

/** Что нужно знать о друге, чтобы наградить пригласившего. */
export interface ReferralFacts {
  readonly id: string
  readonly visitsTotal: number
  /** Участие, чья ссылка привела гостя. null — пришёл сам. */
  readonly referredById: string | null
}

export interface TierOutcome {
  readonly tier: Tier | null
  readonly rates: CheckRates
}

export type WelcomeMoment = 'JOIN' | 'FIRST_PURCHASE'

const TRIGGER: Readonly<Record<WelcomeMoment, ProgramConfig['welcomeBonus']['trigger']>> = {
  JOIN: 'ON_JOIN',
  FIRST_PURCHASE: 'ON_FIRST_PURCHASE',
}

/**
 * Базовый ключ приветственных баллов. Действующий подарок — один на участие;
 * после отмены первой покупки следующая выдаётся ключом с номером
 * (first-purchase-gifts.ts). Префикс общий: по нему история гостя узнаёт приветственные.
 */
export const WELCOME_KEY_PREFIX = 'welcome:'
export const welcomeKey = (membershipId: string): string => `${WELCOME_KEY_PREFIX}${membershipId}`

@Injectable()
export class MembershipRulesService {
  private readonly logger = new Logger(MembershipRulesService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly cash: ReferralCashService,
  ) {}

  /** Статус и ставки для чека — внутри транзакции вызывающего. */
  async tierFor(
    tx: Tx,
    tenantId: string,
    config: ProgramConfig,
    membership: MembershipSnapshot,
  ): Promise<TierOutcome> {
    const referrals = needsReferrals(config.tiers)
      ? await tx.membership.count({
          where: { tenantId, referredById: membership.id, visitsTotal: { gt: 0 } },
        })
      : 0

    const tier = resolveTier(config.tiers, {
      tierId: membership.tierId,
      tierManual: membership.tierManual,
      spentTotal: membership.spentTotal,
      visitsTotal: membership.visitsTotal,
      referrals,
    })

    return { tier, rates: checkRates(config, tier) }
  }

  /**
   * Пересчитать и запомнить статус после чека.
   *
   * Сохранённый статус — то, что видят экраны и отчёты; касса ставки всё равно
   * считает заново. Запись условная: ручной статус, назначенный, пока шёл чек,
   * пересчёт не перетрёт.
   */
  async refreshTier(tenantId: string, membershipId: string, config: ProgramConfig): Promise<void> {
    await this.prisma.forTenant(tenantId, async (tx) => {
      const membership = await tx.membership.findFirst({
        where: { id: membershipId, tenantId },
        select: MEMBERSHIP_RULES_SELECT,
      })

      if (membership === null || membership.tierManual) {
        return
      }

      const { tier } = await this.tierFor(tx, tenantId, config, membership)
      const tierId = tier?.id ?? null

      if (tierId !== membership.tierId) {
        await tx.membership.updateMany({
          where: { id: membershipId, tenantId, tierManual: false },
          data: { tierId },
        })
      }
    })
  }

  /**
   * Пересчитать статусы всех гостей заведения — после правки лестницы.
   *
   * Без этого список с фильтром «Золото» до следующего чека жил бы вчерашними
   * порогами, а карточка — сегодняшними. Ручные статусы не трогаются; правило
   * «автоматически только вверх» действует и здесь. Рекомендации — одним
   * запросом на заведение, а не запросом на каждого гостя.
   *
   * Возвращает, у скольких гостей статус изменился.
   */
  async refreshTenantTiers(tenantId: string, config: ProgramConfig): Promise<number> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const memberships = await tx.membership.findMany({
        where: { tenantId, tierManual: false },
        select: { id: true, tierId: true, spentTotal: true, visitsTotal: true },
      })

      const referrals = new Map<string, number>()

      if (needsReferrals(config.tiers)) {
        const counted = await tx.membership.groupBy({
          by: ['referredById'],
          where: { tenantId, referredById: { not: null }, visitsTotal: { gt: 0 } },
          _count: { _all: true },
        })

        for (const row of counted) {
          if (row.referredById !== null) {
            referrals.set(row.referredById, row._count._all)
          }
        }
      }

      const moves = new Map<string | null, string[]>()

      for (const membership of memberships) {
        const tierId =
          resolveTier(config.tiers, {
            tierId: membership.tierId,
            tierManual: false,
            spentTotal: membership.spentTotal,
            visitsTotal: membership.visitsTotal,
            referrals: referrals.get(membership.id) ?? 0,
          })?.id ?? null

        if (tierId !== membership.tierId) {
          moves.set(tierId, [...(moves.get(tierId) ?? []), membership.id])
        }
      }

      let changed = 0

      for (const [tierId, ids] of moves) {
        const updated = await tx.membership.updateMany({
          where: { tenantId, id: { in: ids }, tierManual: false },
          data: { tierId },
        })
        changed += updated.count
      }

      return changed
    })
  }

  /**
   * Приветственные баллы. Возвращает баланс после подарка или null, если подарка нет.
   *
   * ОДИН ПОДАРОК НА УЧАСТИЕ. Ключ журнала — `welcome:{участие}`: повтор сканирования,
   * повтор чека и гонка двух касс упираются в один и тот же ключ.
   *
   * ТОЛЬКО ДО ПЕРВОГО ВИЗИТА. Условие «визитов ещё нет» делает вызов дешёвым
   * на каждом сканировании: у постоянного гостя до журнала дело не доходит.
   *
   * Контрольной группе не положено: у неё нет баллов вовсе (docs/01, раздел 4.2).
   */
  /**
   * Сколько приветственных баллов положено гостю в этот момент — 0, если не положено.
   *
   * Одно правило для предрасчёта и для самой выдачи: касса показывает «подарок за
   * первую покупку» ровно тогда, когда проведение его выдаст. Раньше предрасчёт
   * о подарке молчал — кассир обещал «станет на карте 50 ฿», а становилось 100.
   */
  async welcomeDue(
    tenantId: string,
    membership: Pick<MembershipSnapshot, 'id' | 'visitsTotal' | 'isControlGroup'>,
    config: ProgramConfig,
    moment: WelcomeMoment,
  ): Promise<number> {
    const offer = welcomeAwaiting(config.welcomeBonus, membership)

    if (offer === null || offer.trigger !== TRIGGER[moment]) {
      return 0
    }

    // Подарок уже у гостя. Проверяем заранее, а не повтором журнала: если владелец
    // с тех пор поменял сумму, повтор с новой суммой журнал справедливо счёл бы
    // чужой операцией — и сканирование гостя упало бы.
    const { active, takenInNetwork } = await this.prisma.forTenant(tenantId, async (tx) => {
      const attempts = await readGiftAttempts(tx, tenantId, welcomeKey(membership.id))
      if (attempts.active !== null) {
        return { active: attempts.active, takenInNetwork: false }
      }
      // «Единая сеть»: подарок новичку один на сеть (владелец 23.12.2026). Гость, который
      // уже покупал или получил подарок в соседнем заведении, здесь не новичок.
      const row = await tx.membership.findFirst({
        where: { id: membership.id, tenantId },
        select: { guestId: true },
      })
      return {
        active: null,
        takenInNetwork: row !== null && (await welcomeTakenInNetwork(tx, row.guestId)),
      }
    })

    return active === null && !takenInNetwork ? offer.amount : 0
  }

  async grantWelcome(
    tenantId: string,
    membership: Pick<MembershipSnapshot, 'id' | 'visitsTotal' | 'isControlGroup'>,
    config: ProgramConfig,
    moment: WelcomeMoment,
  ): Promise<number | null> {
    const bonus = config.welcomeBonus

    if ((await this.welcomeDue(tenantId, membership, config, moment)) === 0) {
      return null
    }

    const { next } = await this.prisma.forTenant(tenantId, async (tx) =>
      readGiftAttempts(tx, tenantId, welcomeKey(membership.id)),
    )
    const idempotencyKey = giftKey(welcomeKey(membership.id), next)

    try {
      const result = await this.ledger.grant(
        {
          membershipId: membership.id,
          amount: bonus.amount,
          idempotencyKey,
          source: 'SYSTEM',
          actorType: 'SYSTEM',
        },
        { tenantId },
      )

      // В сети гость и кассир видят баланс сети, а не одного участия.
      return await this.prisma.forTenant(tenantId, async (tx) =>
        membershipPoints(tx, tenantId, result.entry.membershipId),
      )
    } catch (error) {
      // Две кассы и смена суммы посередине: подарок уже записан первой.
      if (error instanceof IdempotencyKeyReusedError) {
        this.logger.warn(`Приветственные баллы участия ${membership.id} уже выданы`)
        return null
      }

      throw error
    }
  }

  /**
   * Награда пригласившему за первую покупку друга. docs/11, У6 · docs/05, раздел 6.2.
   *
   * ДОЗРЕВАЕТ ПОКУПКОЙ, А НЕ ВСТУПЛЕНИЕМ. Вызывается на чеке друга до его начисления —
   * тем же порядком, что приветственные баллы: повтор чека упрётся в «визиты уже
   * есть» и в ключ.
   *
   * ОДНА НАГРАДА ЗА ДРУГА. Ключ журнала — `referral:{участие друга}`, ссылка
   * `referral` на то же участие: повтор чека, вебхук вслед за кассой и гонка двух
   * касс упираются в него.
   *
   * НЕ СВЕРХ ЛИМИТА. Считаются уже выданные награды пригласившего. Два друга,
   * купившие в одну секунду, могут перешагнуть лимит на одну награду: это дешевле
   * блокировки участия на каждом чеке.
   *
   * Контрольной группе баллов не положено — и за друзей тоже (docs/01, раздел 4.2).
   * Правило действует на момент покупки: выключили приглашения до первого чека
   * друга — награды нет.
   *
   * БАЛЛАМИ ИЛИ ДЕНЬГАМИ — как выбрало заведение этому пригласившему
   * (`referralRewardMode`). Лимит считает награды обоими способами.
   */
  async grantReferral(
    tenantId: string,
    friend: ReferralFacts,
    config: ProgramConfig,
  ): Promise<void> {
    const referral = config.referral
    const inviterId = friend.referredById

    if (!referral.enabled || referral.reward <= 0 || inviterId === null || friend.visitsTotal > 0) {
      return
    }

    const state = await this.prisma.forTenant(tenantId, async (tx) => {
      const base = referralRewardKey(friend.id)
      const [attempts, cashAttempts, inviter, rewarded, rewardedCash] = await Promise.all([
        readGiftAttempts(tx, tenantId, base),
        // Награда деньгами — те же попытки, но в таблице денег.
        tx.referralCashEntry.findMany({
          where: {
            tenantId,
            type: 'EARN',
            OR: [{ idempotencyKey: base }, { idempotencyKey: { startsWith: `${base}:` } }],
          },
          select: { id: true, reversedBy: { select: { id: true } } },
        }),
        tx.membership.findFirst({
          where: { id: inviterId, tenantId },
          select: { isControlGroup: true, referralRewardMode: true },
        }),
        // Только разовые награды: проценты с покупок друзей лимит не съедают.
        // Отменённые тоже не съедают: друг, чью покупку отменили, никого не привёл.
        tx.ledgerEntry.count({
          where: {
            tenantId,
            membershipId: inviterId,
            type: 'GRANT',
            refType: 'referral',
            idempotencyKey: { startsWith: REFERRAL_REWARD_KEY_PREFIX },
            reversedBy: { is: null },
          },
        }),
        tx.referralCashEntry.count({
          where: {
            tenantId,
            membershipId: inviterId,
            type: 'EARN',
            idempotencyKey: { startsWith: REFERRAL_REWARD_KEY_PREFIX },
            reversedBy: { is: null },
          },
        }),
      ])

      return {
        next: attempts.next + cashAttempts.length,
        active: attempts.active !== null || cashAttempts.some((c) => c.reversedBy === null),
        inviter,
        rewarded: rewarded + rewardedCash,
      }
    })

    const idempotencyKey = giftKey(referralRewardKey(friend.id), state.next)

    if (
      state.active ||
      state.inviter === null ||
      state.inviter.isControlGroup ||
      state.rewarded >= referral.limit
    ) {
      return
    }

    if (state.inviter.referralRewardMode === 'CASH') {
      await this.cash.earn(tenantId, {
        membershipId: inviterId,
        amount: referral.reward,
        idempotencyKey,
        friendMembershipId: friend.id,
      })
      return
    }

    try {
      await this.ledger.grant(
        {
          membershipId: inviterId,
          amount: referral.reward,
          idempotencyKey,
          refType: 'referral',
          refId: friend.id,
          source: 'SYSTEM',
          actorType: 'SYSTEM',
        },
        { tenantId },
      )
    } catch (error) {
      // Касса и вебхук одного чека, и сумма награды сменилась посередине.
      if (error instanceof IdempotencyKeyReusedError) {
        this.logger.warn(`Награда за приглашённого ${friend.id} уже выдана`)
        return
      }

      throw error
    }
  }

  /**
   * Отменили чек — и у гостя не осталось ни одной настоящей покупки: подарки
   * первой покупки возвращаются. docs/05, раздел 6.6 · first-purchase-gifts.ts.
   *
   * Вызывается ПОСЛЕ компенсации записей чека, с кассы и из вебхука одинаково.
   * Пока у гостя есть хоть одна неотменённая покупка, подарки остаются: их
   * заработала она, а не отменённый чек.
   *
   * Приветственные баллы забираются, только если заведение дарит их за первую
   * покупку. Подаренные при вступлении — не за покупку, отмена чека их не касается.
   * Если владелец переключил момент подарка уже после того, как гость его получил,
   * подарок будет забран и выдан снова следующей покупкой — гость не теряет ничего.
   *
   * Повтор отмены безопасен: компенсация пишется ключом от отменяемой записи,
   * а уже отменённый подарок не считается действующим.
   */
  async takeBackFirstPurchaseGifts(
    tenantId: string,
    membershipId: string,
    config: ProgramConfig,
  ): Promise<void> {
    const state = await this.prisma.forTenant(tenantId, async (tx) => {
      const purchases = await tx.ledgerEntry.count({
        where: {
          tenantId,
          membershipId,
          type: 'EARN',
          // Чек команды — тоже: приветственные баллы держатся и на нём.
          refType: { in: [...RECEIPT_REF_TYPES] },
          reversedBy: { is: null },
        },
      })

      if (purchases > 0) {
        return null
      }

      const [welcome, referral] = await Promise.all([
        readGiftAttempts(tx, tenantId, welcomeKey(membershipId)),
        readGiftAttempts(tx, tenantId, referralRewardKey(membershipId)),
      ])

      return { welcome, referral }
    })

    if (state === null) {
      return
    }

    const gifts = [
      config.welcomeBonus.trigger === TRIGGER.FIRST_PURCHASE ? state.welcome.active : null,
      state.referral.active,
    ]

    for (const gift of gifts) {
      if (gift === null) {
        continue
      }

      await this.ledger.reverse(
        {
          entryId: gift.id,
          idempotencyKey: `${VOID_GIFT_KEY_PREFIX}${gift.id}`,
          reason: 'RECEIPT_VOIDED',
          source: 'SYSTEM',
          actorType: 'SYSTEM',
        },
        { tenantId },
      )
    }
  }

  /**
   * Друг купил впервые — у пригласившего на одну рекомендацию больше, и статус
   * с условием «привёл друзей» поднимается сразу, а не с его следующего чека.
   * Вызывается ПОСЛЕ начисления другу: рекомендация засчитывается по визиту.
   * `friend` — снимок до чека.
   */
  async refreshInviterTier(
    tenantId: string,
    friend: ReferralFacts,
    config: ProgramConfig,
  ): Promise<void> {
    if (friend.referredById === null || friend.visitsTotal > 0 || !needsReferrals(config.tiers)) {
      return
    }

    await this.refreshTier(tenantId, friend.referredById, config)
  }
}
