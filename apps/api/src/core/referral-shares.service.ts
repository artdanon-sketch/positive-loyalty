import { Injectable } from '@nestjs/common'
import type { ProgramConfig } from '@positive/contracts'

import { AlreadyReversedError, IdempotencyKeyReusedError } from './ledger.errors'
import { LedgerService } from './ledger.service'
import { PrismaService } from './prisma.service'
import { ReferralCashService } from './referral-cash.service'
import { referralShareAmount, referralShareKey, referralSharePrefix } from './referral-shares'

/** Что нужно знать о покупателе, чтобы заплатить его пригласившим. */
export interface ShareBuyer {
  readonly id: string
  readonly referredById: string | null
  readonly isControlGroup: boolean
}

interface Inviter {
  readonly id: string
  readonly isControlGroup: boolean
  readonly mode: 'POINTS' | 'CASH'
}

/**
 * Процент с покупок друзей — до трёх кругов вглубь. docs/02, раздел 5.6.2.
 *
 * Друг купил на 1 000 ฿ деньгами — пригласившему 5 %, его пригласившему 3 %,
 * третьему кругу 1 % (ставки — из настроек заведения). Как у UDS; по умолчанию
 * выключено (referral.ts).
 *
 * ─── ОТ ЧЕГО СЧИТАЕТСЯ ─────────────────────────────────────────────────────
 *
 * От уплаченного деньгами — той же базы, что у начисления и выручки в отчётах.
 * Процент с части, оплаченной баллами, был бы процентом с собственного долга.
 *
 * ─── КОМУ НЕ ПЛАТИМ ────────────────────────────────────────────────────────
 *
 * Контрольная группа не участвует ни с какой стороны: её покупки ничего не
 * приносят пригласившим, а пригласивший из группы ничего не получает — круг
 * пропускается, цепочка идёт дальше. Цепочка обрывается на первом, кого нет
 * в заведении, и на повторе: петля из двух гостей не платит сама себе.
 *
 * ─── ПОВТОР И ОТМЕНА ───────────────────────────────────────────────────────
 *
 * Ключ — друг, чек и круг (referral-shares.ts): повтор чека не платит дважды.
 * Отмена чека забирает проценты обратно. Если пригласивший уже потратил их,
 * его баланс уходит в минус (решение владельца 13.11.2026, docs/05, раздел 6.6):
 * заведение не платит процент за покупку, которой не было.
 *
 * ─── БАЛЛАМИ ИЛИ ДЕНЬГАМИ ──────────────────────────────────────────────────
 *
 * Каждому пригласившему заведение выбирает способ (`referralRewardMode`,
 * владелец 07.12.2026). CASH — процент ложится в ReferralCashEntry с тем же
 * ключом; ключ, уже записанный в любой из двух таблиц, второй раз не платит.
 */
@Injectable()
export class ReferralSharesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly cash: ReferralCashService,
  ) {}

  async give(
    tenantId: string,
    buyer: ShareBuyer,
    receiptId: string,
    basisAmount: number,
    config: ProgramConfig,
  ): Promise<void> {
    const { referral } = config

    if (
      !referral.enabled ||
      buyer.isControlGroup ||
      buyer.referredById === null ||
      basisAmount <= 0 ||
      !referral.levels.some((pct) => pct > 0)
    ) {
      return
    }

    const chain = await this.inviters(tenantId, buyer, referral.levels.length)

    for (const [index, inviter] of chain.entries()) {
      const amount = referralShareAmount(basisAmount, referral.levels[index] ?? 0)

      if (amount <= 0 || inviter.isControlGroup) {
        continue
      }

      const idempotencyKey = referralShareKey(buyer.id, receiptId, index + 1)

      if (await this.cash.keyTaken(tenantId, idempotencyKey)) {
        continue
      }

      if (inviter.mode === 'CASH') {
        await this.cash.earn(tenantId, {
          membershipId: inviter.id,
          amount,
          idempotencyKey,
          friendMembershipId: buyer.id,
          receiptId,
        })
        continue
      }

      try {
        await this.ledger.grant(
          {
            membershipId: inviter.id,
            amount,
            idempotencyKey,
            refType: 'referral',
            refId: receiptId,
            source: 'SYSTEM',
            actorType: 'SYSTEM',
          },
          { tenantId },
        )
      } catch (error) {
        // Касса и вебхук одного чека, а ставка сменилась посередине: первый
        // процент уже записан, второй не нужен.
        if (error instanceof IdempotencyKeyReusedError) {
          continue
        }

        throw error
      }
    }
  }

  /** Отмена чека: забрать проценты этого чека у всех кругов. */
  async takeBack(tenantId: string, buyerMembershipId: string, receiptId: string): Promise<void> {
    await this.cash.takeBack(tenantId, referralSharePrefix(buyerMembershipId, receiptId), receiptId)

    const shares = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.ledgerEntry.findMany({
        where: {
          tenantId,
          type: 'GRANT',
          refType: 'referral',
          refId: receiptId,
          idempotencyKey: { startsWith: referralSharePrefix(buyerMembershipId, receiptId) },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      }),
    )

    for (const share of shares) {
      try {
        await this.ledger.reverse(
          {
            entryId: share.id,
            idempotencyKey: `referral-share-void:${share.id}`,
            reason: 'RECEIPT_VOIDED',
            source: 'SYSTEM',
            actorType: 'SYSTEM',
          },
          { tenantId },
        )
      } catch (error) {
        if (error instanceof AlreadyReversedError) {
          continue
        }

        throw error
      }
    }
  }

  /**
   * Частичный возврат чека друга: уменьшить проценты пригласившим пропорционально возвращённым
   * деньгам — баллами (журнал) и деньгами (ReferralCashEntry). Решение владельца 22.12.2026:
   * «уменьшать». До этого проценты забирала только полная отмена, и за возвращённую часть покупки
   * пригласивший оставлял себе процент.
   *
   * Доля считается той же пропорцией, что начисление самому гостю (`partOfEarned`) и награда
   * блогеру (`refundFromCommit`): цель уменьшения = исходный процент × возвращённые деньги / база,
   * вниз; в журнал пишется только разница с уже снятым, ключ содержит цель — повтор не задваивает.
   *
   * ⚠ Полную отмену чека по-прежнему делает `takeBack` (путь «отмена чека», не «частичный возврат»):
   * как и у начисления самому гостю, два пути не комбинируются на одном чеке.
   */
  async refundPart(
    tenantId: string,
    buyerMembershipId: string,
    receiptId: string,
    refundedMoney: number,
    basis: number,
  ): Promise<void> {
    if (refundedMoney <= 0 || basis <= 0) {
      return
    }

    const money = Math.min(refundedMoney, basis)
    const prefix = referralSharePrefix(buyerMembershipId, receiptId)

    const shares = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.ledgerEntry.findMany({
        where: {
          tenantId,
          type: 'GRANT',
          refType: 'referral',
          refId: receiptId,
          idempotencyKey: { startsWith: prefix },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, membershipId: true, amount: true },
      }),
    )

    for (const share of shares) {
      const target = Math.floor((share.amount * money) / basis)

      if (target <= 0) {
        continue
      }

      const partKeyPrefix = `referral-share-part:${share.id}:`
      const prior = await this.prisma.forTenant(tenantId, async (tx) =>
        tx.ledgerEntry.aggregate({
          where: {
            tenantId,
            type: 'ADJUST',
            refType: 'referral',
            refId: receiptId,
            idempotencyKey: { startsWith: partKeyPrefix },
          },
          _sum: { amount: true },
        }),
      )
      const already = -(prior._sum.amount ?? 0)
      const delta = target - already

      if (delta <= 0) {
        continue
      }

      try {
        await this.ledger.reduceReferralShare(
          {
            membershipId: share.membershipId,
            amount: -delta,
            idempotencyKey: `${partKeyPrefix}${String(target)}`,
            refId: receiptId,
            source: 'SYSTEM',
            actorType: 'SYSTEM',
          },
          { tenantId },
        )
      } catch (error) {
        // Два досыла одного возврата целятся в один ключ: второй не нужен.
        if (!(error instanceof IdempotencyKeyReusedError)) {
          throw error
        }
      }
    }

    // Пригласившие с наградой деньгами — тем же способом в своей таблице.
    await this.cash.refundPart(tenantId, prefix, receiptId, money, basis)
  }

  /** Пригласившие по кругам, ближний первым. Обрывается на чужом и на петле. */
  private async inviters(tenantId: string, buyer: ShareBuyer, depth: number): Promise<Inviter[]> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const chain: Inviter[] = []
      const seen = new Set<string>([buyer.id])
      let next = buyer.referredById

      while (next !== null && chain.length < depth && !seen.has(next)) {
        const inviter = await tx.membership.findFirst({
          where: { id: next, tenantId },
          select: {
            id: true,
            isControlGroup: true,
            referredById: true,
            referralRewardMode: true,
          },
        })

        if (inviter === null) {
          break
        }

        seen.add(inviter.id)
        chain.push({
          id: inviter.id,
          isControlGroup: inviter.isControlGroup,
          mode: inviter.referralRewardMode,
        })
        next = inviter.referredById
      }

      return chain
    })
  }
}
