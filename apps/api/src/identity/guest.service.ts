import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import type {
  GuestCardCodeResult,
  GuestLoginMethod,
  GuestLogins,
  GuestMe,
  GuestPointsIntent,
  GuestQrToken,
  GuestSavings,
  GuestWallet,
  WalletVisits,
  WalletVoucher,
  WelcomeBonus,
  WelcomeOffer,
} from '@positive/contracts'
import {
  offerHowTo,
  offerTitle,
  orderUrlFrom,
  ProgramConfig,
  tillGiftOf,
  voucherSteps,
} from '@positive/contracts'

import { getEnv } from '../common/config/env'
import { maskPhone } from '../common/pii/mask-phone'
import { signGuestQrToken } from '../common/tenant/access-token'
import { BirthdayService } from '../core/birthday.service'
import { GuestCardCodeService } from '../core/guest-card-code.service'
import { posLinkedTenants, tillRedeemsCode } from '../core/pos-link'
import { upcomingExpiry } from '../core/points-expiry'
import { PrismaService } from '../core/prisma.service'
import { resolveTier, tierProgress } from '../core/tiers'
import { VisitCardService } from '../core/visit-card.service'
import { welcomeAwaiting } from '../core/welcome-offer'
import { activePointsIntent } from '../core/points-intent'
import { guestNetworkPoints } from '../core/points-network'
import type { UpdateGuestProfileInput } from '@positive/contracts'

import { currentGuestId } from './current-guest'
import { walletSpecial } from './wallet-special'

/** Токен на кассу живёт пять минут: экран открыт у стойки, а не хранится. */
const QR_TTL_SECONDS = 300

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Сколько дней осталось до сгорания, с точки зрения СЕРВЕРА.
 *
 * Округление вверх: до полуночи послезавтра — это «два дня», а не «один
 * с хвостиком». Гость планирует днями, а не часами.
 *
 * Ноль означает «сегодня последний день». Ниже нуля не опускаемся: в кошелёк
 * просроченные не попадают, и отрицательное число означало бы ошибку выборки,
 * а не срочность.
 */
const daysUntil = (expiresAt: Date, now: Date): number =>
  Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / DAY_MS))

/**
 * Приветственные, которые гость ещё получит — тем же правилом, что касса
 * (`welcomeAwaiting`). «При первом визите» (ON_JOIN) касса дарит при первом
 * сканировании, до покупки: начисленный подарок виден баллами — обещание снимаем.
 */
const welcomePending = (
  bonus: WelcomeBonus | null,
  row: { visitsTotal: number; isControlGroup: boolean; pointsBalance: number },
): WelcomeOffer | null => {
  const offer = bonus === null ? null : welcomeAwaiting(bonus, row)

  return offer?.trigger === 'ON_JOIN' && row.pointsBalance > 0 ? null : offer
}

@Injectable()
export class GuestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly birthdays: BirthdayService,
    private readonly cardCodes: GuestCardCodeService,
    private readonly visits: VisitCardService,
  ) {}

  async me(): Promise<GuestMe> {
    const guestId = currentGuestId()

    const guest = await this.prisma.forGuest(guestId, async (tx) =>
      tx.guest.findFirst({ where: { id: guestId } }),
    )

    if (guest === null) {
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Гость не найден' },
      })
    }

    return {
      id: guest.id,
      displayName: guest.displayName,
      mode: guest.mode,
      locale: guest.locale,
      phoneMasked: maskPhone(guest.phoneE164),
      birthday: guest.birthday === null ? null : guest.birthday.toISOString().slice(0, 10),
    }
  }

  /** Способы входа: телефон, если он есть, и привязанные аккаунты — без самих адресов. */
  async logins(): Promise<GuestLogins> {
    const guestId = currentGuestId()
    const [guest, identities] = await this.prisma.forGuest(guestId, async (tx) =>
      Promise.all([
        tx.guest.findFirst({ where: { id: guestId }, select: { phoneE164: true } }),
        tx.guestIdentity.findMany({ where: { guestId }, select: { provider: true } }),
      ]),
    )
    const methods = new Set<GuestLoginMethod>(guest?.phoneE164 == null ? [] : ['PHONE'])
    for (const { provider } of identities) {
      methods.add(provider)
    }

    return { methods: [...methods] }
  }

  /**
   * День рождения — один раз. docs/02, раздел 2.7.
   *
   * Запись условная, «где дня рождения ещё нет»: вторая попытка, даже одновременная,
   * ничего не меняет и получает отказ. Иначе подарок ко дню рождения можно было бы
   * получать каждый месяц, переставляя дату.
   */
  async setBirthday(date: string): Promise<GuestMe> {
    const guestId = currentGuestId()

    const updated = await this.prisma.forGuest(guestId, async (tx) =>
      tx.guest.updateMany({
        where: { id: guestId, birthday: null },
        data: { birthday: new Date(`${date}T00:00:00.000Z`) },
      }),
    )

    if (updated.count === 0) {
      throw new ConflictException({
        error: {
          code: 'BIRTHDAY_ALREADY_SET',
          message: 'День рождения уже указан — изменить его может только поддержка',
        },
      })
    }

    return this.me()
  }

  /**
   * Изменить имя и язык. docs/02, раздел 2.12.
   *
   * ЯЗЫК ЗДЕСЬ НЕ КОСМЕТИКА: на нём уходят сообщения заведения. Гость, читающий
   * по-тайски, не должен получать рассылку по-русски только потому, что открыл
   * карту с чужого телефона.
   *
   * Границу держит база: политика `guest_self` пускает правку только своей строки.
   */
  async updateProfile(input: UpdateGuestProfileInput): Promise<GuestMe> {
    const guestId = currentGuestId()

    await this.prisma.forGuest(guestId, async (tx) => {
      await tx.guest.update({
        where: { id: guestId },
        data: { displayName: input.displayName, locale: input.locale },
      })
    })

    return this.me()
  }

  /** «Коплю / Трачу». Баллов не касается: списание проводит кассир обычным чеком. */
  async setPointsIntent({ intent }: GuestPointsIntent): Promise<GuestPointsIntent> {
    const guestId = currentGuestId()

    await this.prisma.forGuest(guestId, async (tx) => {
      await tx.guest.update({
        where: { id: guestId },
        data: { pointsIntent: intent, pointsIntentAt: new Date() },
      })
    })

    return { intent }
  }

  /**
   * Что сгорит у гостя ближайшим днём, по каждому участию.
   *
   * СЧИТАЕМ ТОЛЬКО ТАМ, ГДЕ СРОК ЗАДАН. Заведений без сгорания большинство,
   * и лезть за их историей ради заведомого `null` — лишние запросы на каждое
   * открытие карты.
   *
   * БЕРЁМ ПОСЛЕДНИЕ ДВЕСТИ НАЧИСЛЕНИЙ. Их хватает с запасом: сгорает самая
   * старая партия, а гость с тысячей операций и без того тратит быстрее,
   * чем копит.
   */
  private async expiringByMembership(
    guestId: string,
    rows: ReadonlyArray<{ id: string; tenantId: string; tenant: { settings: unknown } }>,
  ): Promise<Map<string, { points: number; at: string }>> {
    const now = new Date()
    const result = new Map<string, { points: number; at: string }>()

    const withExpiry = rows.flatMap((row) => {
      const program = ProgramConfig.safeParse(row.tenant.settings ?? {})
      const days = program.success ? program.data.pointsExpireDays : null

      return days === null ? [] : [{ membershipId: row.id, days }]
    })

    if (withExpiry.length === 0) {
      return result
    }

    await this.prisma.forGuest(guestId, async (tx) => {
      for (const item of withExpiry) {
        const entries = await tx.ledgerEntry.findMany({
          where: { membershipId: item.membershipId },
          // Порядок окна — по дате записи; партии по дате операции сортирует
          // сам расчёт (points-expiry.ts).
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: 200,
          select: { amount: true, occurredAt: true, createdAt: true },
        })

        const earns = entries
          .filter((entry) => entry.amount > 0)
          .map((entry) => ({ at: entry.occurredAt ?? entry.createdAt, amount: entry.amount }))

        const spent = entries
          .filter((entry) => entry.amount < 0)
          .reduce((sum, entry) => sum + Math.abs(entry.amount), 0)

        const upcoming = upcomingExpiry(earns, spent, item.days, now)

        if (upcoming !== null) {
          result.set(item.membershipId, {
            points: upcoming.points,
            at: upcoming.at.toISOString(),
          })
        }
      }
    })

    return result
  }

  /**
   * Кошелёк — участия во всех заведениях. Гостевой контур RLS отдаёт ровно
   * свои строки: и участия, и витрины заведений (миграция 20260826230000).
   * Никакого перебора тенантов в коде: изоляцию держит база.
   *
   * `detail` — адрес «Заказать» у заведений и пометка подарков соседей. Без него
   * этих полей в ответе нет: строгая схема старых сборок приложения их не знает,
   * а сборка в APK живёт на телефоне, пока гость не обновит приложение.
   *
   * НОВОЕ ПОЛЕ — ТОЛЬКО ПО НОВОМУ ПАРАМЕТРУ. `detail=1` и `detail=2` просят сборки,
   * которые уже на телефонах: 16.12.2026 `partner` добавили к ним, и карта перестала
   * открываться. Стережёт тест `guest-old-apps.integration-spec.ts`.
   */
  async wallet(
    level: 0 | 1 | 2 = 0,
    withPartner = false,
    withOffers = false,
    withShared = false,
    withIntent = false,
    withVisits = false,
  ): Promise<GuestWallet> {
    // 2 — ещё и welcomePending: строгая схема сборок с detail=1 (APK 141) его не знает.
    const detail = level > 0
    const guestId = currentGuestId()

    // Подарок ко дню рождения — до чтения кошелька: баллы и сертификат гость видит сразу.
    await this.birthdays.grantDue(guestId)

    const rows = await this.prisma.forGuest(guestId, async (tx) =>
      tx.membership.findMany({
        where: { guestId },
        include: {
          tenant: { select: { brandName: true, settings: true, pointsNetworkId: true } },
        },
        orderBy: [{ lastVisitAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
      }),
    )
    // Сети, где гость уже покупал: подарок новичку там больше не положен нигде.
    const veterans = new Set(
      rows.flatMap((row) =>
        row.tenant.pointsNetworkId !== null && row.visitsTotal > 0
          ? [row.tenant.pointsNetworkId]
          : [],
      ),
    )
    // «Единая сеть»: у заведений сети — баланс всей сети (core/points-network.ts).
    const pointsHere = guestNetworkPoints(
      rows.map((row) => ({
        tenantId: row.tenantId,
        pointsBalance: row.pointsBalance,
        pointsNetworkId: row.tenant.pointsNetworkId,
      })),
    )

    // У каких заведений свой бот (`detail`). Таблица ботов гостю закрыта (там ключ) —
    // читается под контуром заведения, наружу — только «есть / нет».
    const withBot = detail ? await this.venuesWithBot(rows.map((row) => row.tenantId)) : null
    // Где гость — блогер-партнёр (`partner=1`): таблица блогеров под контуром заведения.
    const partnerOf = withPartner ? await this.partnerMemberships(rows) : null
    // Карточки посещений (`visits=1`) — тоже под контуром заведения.
    const visitsOf = withVisits ? await this.visitCards(rows) : null

    // Что сгорит ближайшим днём — одним запросом на все участия: гость должен
    // узнать заранее, а не обнаружить пропажу баллов у стойки.
    const expiring = await this.expiringByMembership(guestId, rows)

    const memberships = rows.map((row) => {
      // Статус — тем же расчётом, что у кассы. Рекомендации гостю не посчитать:
      // чужие участия гостевой контур не отдаёт, — поэтому ноль, и условие
      // по рекомендациям на карте не показывается.
      const program = ProgramConfig.safeParse(row.tenant.settings ?? {})
      const tiers = program.success ? program.data.tiers : []
      const referral = program.success ? program.data.referral : null
      const facts = {
        tierId: row.tierId,
        tierManual: row.tierManual,
        spentTotal: row.spentTotal,
        visitsTotal: row.visitsTotal,
        referrals: 0,
      }
      const tier = resolveTier(tiers, facts)
      const progress = tierProgress(tiers, tier, facts)

      return {
        tenantId: row.tenantId,
        brandName: row.tenant.brandName,
        points: pointsHere.get(row.tenantId) ?? row.pointsBalance,
        visitsTotal: row.visitsTotal,
        lastVisitAt: row.lastVisitAt?.toISOString() ?? null,
        isControlGroup: row.isControlGroup,
        // Тем же правилом, что GET …/referral: приглашения что-то дают — разовые
        // баллы или процент с покупок друзей, — и группе сравнения баллов не положено.
        inviteReward:
          referral !== null &&
          referral.enabled &&
          (referral.reward > 0 || referral.levels.some((pct) => pct > 0)) &&
          !row.isControlGroup
            ? referral.reward
            : null,
        expiring: expiring.get(row.id) ?? null,
        ...(withBot === null
          ? {}
          : {
              orderUrl: orderUrlFrom(program.success ? program.data.ordering : null),
              venueBot: withBot.has(row.tenantId),
              ...(level === 2
                ? {
                    // Подарок новичку — один на сеть: покупал в соседнем заведении сети —
                    // здесь не обещаем (касса не даст: MembershipRulesService.welcomeDue).
                    welcomePending:
                      row.tenant.pointsNetworkId !== null &&
                      veterans.has(row.tenant.pointsNetworkId)
                        ? null
                        : welcomePending(program.success ? program.data.welcomeBonus : null, row),
                  }
                : {}),
            }),
        ...(partnerOf === null ? {} : { partner: partnerOf.has(row.id) }),
        ...(withShared ? { sharedPoints: row.tenant.pointsNetworkId } : {}),
        ...(visitsOf === null ? {} : { visits: visitsOf.get(row.id) ?? null }),
        tier: tier === null ? null : { name: tier.name },
        nextTier:
          progress === null
            ? null
            : {
                name: progress.next.name,
                spentLeft: progress.spentLeft,
                visitsLeft: progress.visitsLeft,
              },
      }
    })

    return {
      // По участиям, а не по `points`: общий баланс сети стоит у каждого её заведения.
      totalPoints: rows.reduce((sum, row) => sum + row.pointsBalance, 0),
      memberships,
      vouchers: await this.vouchers(
        guestId,
        detail,
        new Map(rows.map((row) => [row.tenantId, row.tenant.brandName])),
        withOffers,
      ),
      ...(withIntent ? { pointsIntent: await this.pointsIntent(guestId) } : {}),
    }
  }

  private async pointsIntent(guestId: string): Promise<GuestPointsIntent['intent'] | null> {
    const guest = await this.prisma.forGuest(guestId, async (tx) =>
      tx.guest.findFirst({
        where: { id: guestId },
        select: { pointsIntent: true, pointsIntentAt: true },
      }),
    )

    return guest === null ? null : activePointsIntent(guest)
  }

  /**
   * Непотраченные промокоды гостя.
   *
   * ИЗОЛЯЦИЮ ДЕРЖИТ БАЗА, А НЕ ЭТОТ ЗАПРОС. Гостевой контур RLS отдаёт
   * промокоды по объявленному `app.guest_id` — и заодно акции, по которым
   * они выданы (миграция 20260909200000, политики `guest_grants`
   * и `guest_offers`). Поэтому здесь нет ни перебора заведений, ни фильтра
   * по тенанту: их отсутствие — не упущение, а следствие того, что границу
   * стережёт не код.
   *
   * ПОГАШЕННЫЕ И ПРОСРОЧЕННЫЕ НЕ ПОКАЗЫВАЕМ. Кошелёк отвечает на вопрос
   * «что я могу получить сейчас». Просроченный код в списке — это обещание,
   * которое не выполнят у стойки.
   */
  private async vouchers(
    guestId: string,
    detail: boolean,
    memberVenues: ReadonlyMap<string, string>,
    withOffers: boolean,
  ): Promise<WalletVoucher[]> {
    const now = new Date()

    // Язык гостя читается здесь, а не передаётся сверху: он нужен ТОЛЬКО
    // для текстов подарка, и тащить его через кошелёк значило бы связать
    // два независимых куска ради одного поля.
    const { rows, locale } = await this.prisma.forGuest(guestId, async (tx) => {
      const guest = await tx.guest.findFirst({ where: { id: guestId }, select: { locale: true } })

      const grants = await tx.offerGrant.findMany({
        where: { guestId, state: 'ISSUED', expiresAt: { gt: now } },
        select: {
          id: true,
          offerId: true,
          tenantId: true,
          code: true,
          nonce: true,
          issuedAt: true,
          startsAt: true,
          expiresAt: true,
          offer: { select: { i18n: true, visibility: true, reward: true } },
        },
        orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
      })

      return { rows: grants, locale: guest?.locale ?? 'ru' }
    })

    // Касса POSitive промокоды лояльности не гасит — гостю говорим, кому показать
    // код (voucherSteps). Кроме кодов, которые касса выдала сама: их она гасит.
    const posLinked = await posLinkedTenants(
      this.prisma,
      rows.map((row) => row.tenantId),
    )
    // Названия заведений с участием гостя уже прочитаны кошельком; отдельно — только
    // подарки соседей, где гость не участник (обычно их нет — и запросов нет).
    const venues = new Map([
      ...memberVenues,
      ...(await this.venueNames(
        rows.map((row) => row.tenantId).filter((tenantId) => !memberVenues.has(tenantId)),
      )),
    ])

    // Сгорающие первыми — сверху: гость должен успеть воспользоваться тем,
    // что истекает раньше, а не тем, что выдали позже.
    return rows.map((row) => {
      const special = walletSpecial(row, now, locale)

      return {
        grantId: row.id,
        offerId: row.offerId,
        tenantId: row.tenantId,
        venue: venues.get(row.tenantId) ?? '—',
        title: offerTitle(row.offer.i18n, locale),
        code: row.code,
        expiresAt: row.expiresAt.toISOString(),
        expiresInDays: daysUntil(row.expiresAt, now),
        howTo: [
          // Срок и чек-минимум — первой строкой: их увидят и сборки, которые карточки
          // спецпредложения ещё не знают.
          ...(special === null ? [] : [special.terms]),
          ...voucherSteps(
            offerHowTo(row.offer.i18n, locale),
            locale,
            // Касса POSitive гасит подарок, только если понимает, что он даёт (баллы и штампы
            // партнёрства — нет): иначе «покажите на кассе» было бы обещанием, которое касса не выполнит.
            tillRedeemsCode(
              posLinked,
              row.tenantId,
              row.nonce,
              getEnv().posTillRedeemsCodes && tillGiftOf(row.offer.reward) !== null,
            ),
          ),
        ],
        // Подарок соседа — акция, рождённая условием партнёрства (docs/07): её видимость
        // PARTNER. Дарит заведение подарка (`venue`), а не то, где гость его заработал.
        ...(detail ? { partner: row.offer.visibility === 'PARTNER' } : {}),
        ...(withOffers ? { special } : {}),
      }
    })
  }

  /**
   * Заведения из списка, у которых есть свой включённый бот. Под контуром КАЖДОГО
   * заведения: политика tenant_isolation на VenueBot принудительная, и запрос без
   * контура отдаёт роли приложения пустоту — «бота нет» у всех.
   */
  private async venuesWithBot(tenantIds: readonly string[]): Promise<Set<string>> {
    const withBot = new Set<string>()

    for (const tenantId of new Set(tenantIds)) {
      const bot = await this.prisma.forTenant(tenantId, async (tx) =>
        tx.venueBot.findFirst({ where: { tenantId, isActive: true }, select: { id: true } }),
      )

      if (bot !== null) {
        withBot.add(tenantId)
      }
    }

    return withBot
  }

  /** Карточки посещений по участиям гостя. Под контуром каждого заведения. */
  private async visitCards(
    rows: readonly { id: string; tenantId: string }[],
  ): Promise<Map<string, WalletVisits | null>> {
    const found = new Map<string, WalletVisits | null>()
    for (const row of rows) {
      found.set(row.id, await this.visits.forWallet(row.tenantId, row.id))
    }

    return found
  }

  /** Участия гостя, привязанные к блогеру-партнёру. Под контуром каждого заведения. */
  private async partnerMemberships(
    rows: readonly { id: string; tenantId: string }[],
  ): Promise<Set<string>> {
    const found = new Set<string>()

    for (const row of rows) {
      const partner = await this.prisma.forTenant(row.tenantId, async (tx) =>
        tx.partner.findFirst({
          where: { tenantId: row.tenantId, membershipId: row.id },
          select: { id: true },
        }),
      )

      if (partner !== null) {
        found.add(row.id)
      }
    }

    return found
  }

  /**
   * Названия заведений, где лежат подарки гостя, — под контуром КАЖДОГО заведения,
   * а не гостя (как `posLinkedTenants`).
   *
   * ПОДАРОК СОСЕДА ЛЕЖИТ ТАМ, ГДЕ ГОСТЬ ЕЩЁ НЕ УЧАСТНИК. Условие партнёрства выдаёт
   * код заведения-донора, а участия у донора не заводит. Политика `guest_tenants`
   * отдаёт гостю только заведения с его участием — и связь «подарок → заведение»
   * приходила пустой: кошелёк падал 500, карта гостя не открывалась целиком
   * (стенд 15.12.2026, первый же партнёрский подарок).
   *
   * Идентификаторы — из собственных подарков гостя, которые отдала его политика:
   * чужого заведения по своему выбору так не прочитать. Наружу — только название.
   */
  private async venueNames(tenantIds: readonly string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>()

    for (const tenantId of new Set(tenantIds)) {
      const tenant = await this.prisma.forTenant(tenantId, async (tx) =>
        tx.tenant.findFirst({ where: { id: tenantId }, select: { brandName: true } }),
      )

      if (tenant !== null) {
        names.set(tenantId, tenant.brandName)
      }
    }

    return names
  }

  // Не async: подпись токена синхронная, а пустой async обещает ожидание,
  // которого нет. Promise в сигнатуре контроллера это не ломает.
  qrToken(): GuestQrToken {
    const guestId = currentGuestId()

    return {
      token: signGuestQrToken({ guestId }, getEnv().accessTokenSecret, QR_TTL_SECONDS),
      expiresIn: QR_TTL_SECONDS,
    }
  }

  /**
   * Оплаты баллами по чеку (REDEEM не за подарок — POINTS_PAYMENT в history-kind.ts) за
   * вычетом их отмен. Подарок за баллы сюда не входит: это обмен, а не скидка с чека. Под RLS гостя: чужие записи запрос не увидит, даже если ошибиться в where.
   */
  async savings(): Promise<GuestSavings> {
    const guestId = currentGuestId()
    const rows = await this.prisma.forGuest(
      guestId,
      async (tx) =>
        tx.$queryRaw<{ saved: bigint | null }[]>`
        SELECT -sum(l.amount) AS saved
        FROM "LedgerEntry" l
        LEFT JOIN "LedgerEntry" o ON o.id = l."reversalOfId"
        WHERE (l."guestId" = ${guestId} OR l."guestId" IN (SELECT merged_guest_ids(${guestId})))
          AND (
            (l.type = 'REDEEM' AND l."refType" IS DISTINCT FROM 'catalog_item')
            OR (l.type = 'REVERSAL' AND o.type = 'REDEEM' AND o."refType" IS DISTINCT FROM 'catalog_item')
          )
      `,
    )

    return { saved: Math.max(0, Number(rows[0]?.saved ?? 0)) }
  }

  /** Код карты на срок QR; пока карта открыта и спрашивает, код тот же. */
  cardCode(): GuestCardCodeResult {
    const code = this.cardCodes.issue(currentGuestId(), QR_TTL_SECONDS)

    return { code, expiresIn: this.cardCodes.secondsLeft(code) }
  }
}
