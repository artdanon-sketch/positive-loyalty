import { Injectable, Logger } from '@nestjs/common'
import {
  dateWords,
  localTime,
  offerTitle,
  specialLang,
  tillGiftOf,
  VisitItem,
  visitItemWords,
} from '@positive/contracts'
import type {
  GuestNoticeForecast,
  GuestNoticeSettings,
  SpecialLang,
  VisitCardState,
} from '@positive/contracts'

import { getEnv } from '../common/config/env'
import { BIRTHDAY_KEY_PREFIX } from '../core/birthday.service'
import { membershipPoints } from '../core/points-network'
import { isReferralShare } from '../core/points-notice'
import { posLinkedTenants, tillRedeemsCode } from '../core/pos-link'
import { PrismaService } from '../core/prisma.service'
import { VisitCardService, visitSettings } from '../core/visit-card.service'

import type { Prisma } from '../generated/prisma/client'

import { GuestNotifierService } from './guest-notifier.service'
import { composePoints, nightEnd } from './points-notice'
import type { NoticeEntry, PointsMessage } from './points-notice'
import { balanceLine, giftText, OPEN_CARD, visitText } from './points-notice.texts'
import { PushService } from './push.service'
import { TelegramBotService } from './telegram-bot.service'

/**
 * Личные сообщения гостю: изменились баллы, подарили подарок. docs/02, раздел 5.6.15.
 *
 * Устроено как новости о заказах (order-notice.service.ts): строка рождается вместе с
 * операцией, шлёт разгребатель. Отличие — берётся ГОСТЬ ЦЕЛИКОМ: несколько записей одного чека
 * складываются в одно сообщение.
 *
 * НОЧЬЮ (22:00–9:00 заведения). Чек и возврат — как днём: гость только что стоял у кассы.
 * Ручная правка, подарок и бонусы — сразу, но без звука; у кого только приложение, получит
 * утром: уведомление на телефоне без звука не послать.
 *
 * СБОЙ МЕЖДУ ОТПРАВКОЙ И ОТМЕТКОЙ. Процесс, убитый в эту секунду, через две минуты отправит
 * сообщение ещё раз: у Telegram нет ключа повтора. Потерять сообщение хуже, чем повторить.
 */

/** Гостей с сообщениями за проход. */
const BATCH = 20
const MAX_ATTEMPTS = 5
const HOUR_MS = 60 * 60 * 1000
/** «Спасибо за покупку» через сутки хуже молчания. */
const STALE_MS = 24 * HOUR_MS
/** Сводка по друзьям и так ждёт до одиннадцати утра. */
const DIGEST_STALE_MS = 72 * HOUR_MS

type Outcome = 'SENT' | 'STALE' | 'MUTED' | 'NO_CHANNEL' | 'FAILED'

interface ClaimedNotice {
  id: string
  tenantId: string
  guestId: string
  entryId: string | null
  grantId: string | null
  attempts: number
  createdAt: Date
}

type VisitFacts = {
  readonly rows: ReadonlyArray<{
    readonly id: string
    readonly visitMark: {
      readonly item: unknown
      readonly voidedAt: Date | null
      readonly gift: { readonly id: string; readonly state: string; readonly item: unknown } | null
    } | null
  }>
  readonly state: VisitCardState
} | null

/**
 * Отметки одного гостя — одним сообщением: счёт на карточке у них общий. Отменённая до
 * отправки отметка — не новость.
 */
const visitMessages = (
  visit: VisitFacts,
  notices: ReadonlyMap<string, ClaimedNotice>,
  lang: SpecialLang,
  now: Date,
): PointsMessage[] => {
  const live = (visit?.rows ?? []).flatMap(({ id, visitMark }) => {
    const born = notices.get(id)?.createdAt
    const fresh = born !== undefined && now.getTime() - born.getTime() <= STALE_MS
    return visitMark !== null && visitMark.voidedAt === null && fresh
      ? [{ id, item: visitMark.item, gift: visitMark.gift }]
      : []
  })
  if (visit === null || live.length === 0) {
    return []
  }
  // Девятая отметка одной пачки могла закрыть карточку, а десятая — начать новую.
  const gifts = new Map(
    live.flatMap(({ gift }) => (gift?.state === 'ISSUED' ? [[gift.id, gift.item] as const] : [])),
  )

  return [
    {
      noticeIds: live.map(({ id }) => id),
      // Гость только что вышел от мастера — как чек, и ночью со звуком.
      awaited: true,
      text: visitText(
        {
          marks: live.map(({ item }) => visitItemWords(VisitItem.parse(item), lang)),
          gifts: [...gifts.values()].map((item) => visitItemWords(VisitItem.parse(item), lang)),
          done: visit.state.done,
          needed: visit.state.needed,
        },
        lang,
      ),
    },
  ]
}

interface Venue {
  readonly brandName: string
  readonly timezone: string
}

@Injectable()
export class PointsNoticeService {
  private readonly logger = new Logger(PointsNoticeService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifier: GuestNotifierService,
    private readonly telegram: TelegramBotService,
    private readonly push: PushService,
    private readonly visits: VisitCardService,
  ) {}

  /** Один проход. Возвращает, сколько сообщений ушло. */
  async tick(now: Date = new Date()): Promise<number> {
    const claimed = await this.prisma.$queryRaw<ClaimedNotice[]>`
      SELECT * FROM claim_points_notices(${BATCH}::int)
    `
    const byGuest = new Map<string, ClaimedNotice[]>()
    for (const notice of claimed) {
      const key = `${notice.tenantId}:${notice.guestId}`
      byGuest.set(key, [...(byGuest.get(key) ?? []), notice])
    }

    const sent = await Promise.all(
      [...byGuest.values()].map(async (notices) => {
        try {
          return await this.handle(notices, now)
        } catch (error) {
          // Один сломанный гость не задерживает остальных: строки вернутся сами.
          this.logger.warn(
            `Сообщение о баллах ${notices[0]?.id ?? ''} не отправлено: ${error instanceof Error ? error.message : String(error)}`,
          )
          await this.giveUp(notices)
          return 0
        }
      }),
    )

    return sent.reduce((total, count) => total + count, 0)
  }

  /** Узнает ли гость о правке или подарке — для карточки гостя в бэк-офисе. */
  async forecast(tenantId: string, guestId: string): Promise<GuestNoticeForecast> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const [guest, identity, last, devices] = await Promise.all([
        tx.guest.findUnique({ where: { id: guestId }, select: { pointsNotices: true } }),
        tx.guestIdentity.findFirst({
          where: { guestId, provider: 'TELEGRAM' },
          select: { createdAt: true },
        }),
        // Прошлое сообщение упёрлось в закрытого бота — и это, скорее всего, упрётся.
        tx.guestPointsNotice.findFirst({
          where: { tenantId, guestId, outcome: { in: ['SENT', 'NO_CHANNEL'] } },
          orderBy: { doneAt: 'desc' },
          select: { outcome: true, doneAt: true },
        }),
        this.push.reachable(tx, [guestId]),
      ])

      if (guest?.pointsNotices === false) {
        return 'MUTED'
      }
      // Отказ, случившийся до того, как гость подключил Telegram, о Telegram ничего не говорит.
      const refused =
        last?.outcome === 'NO_CHANNEL' &&
        last.doneAt !== null &&
        identity !== null &&
        last.doneAt > identity.createdAt
      const viaTelegram = this.telegram.enabled && identity !== null && !refused

      return viaTelegram || devices.length > 0 ? 'WILL_SEND' : 'NO_CHANNEL'
    })
  }

  /**
   * То же для ответа владельцу: операция уже проведена, и сбой прогноза не должен превратить
   * её в ошибку на экране.
   */
  async forecastField(
    tenantId: string,
    guestId: string,
  ): Promise<{ notice?: GuestNoticeForecast }> {
    try {
      return { notice: await this.forecast(tenantId, guestId) }
    } catch (error) {
      this.logger.warn(
        `Не узнали, дойдёт ли сообщение: ${error instanceof Error ? error.message : String(error)}`,
      )
      return {}
    }
  }

  async settings(guestId: string): Promise<GuestNoticeSettings> {
    const guest = await this.prisma.forGuest(guestId, (tx) =>
      tx.guest.findUnique({ where: { id: guestId }, select: { pointsNotices: true } }),
    )
    return { points: guest?.pointsNotices ?? true }
  }

  async saveSettings(
    guestId: string,
    { points }: GuestNoticeSettings,
  ): Promise<GuestNoticeSettings> {
    await this.prisma.forGuest(guestId, (tx) =>
      tx.guest.update({ where: { id: guestId }, data: { pointsNotices: points } }),
    )
    return { points }
  }

  private async handle(claimed: readonly ClaimedNotice[], now: Date): Promise<number> {
    const [first] = claimed
    if (first === undefined) {
      return 0
    }
    const { tenantId } = first
    const notices = new Map(claimed.map((notice) => [notice.id, notice]))
    const facts = await this.read(tenantId, first.guestId, claimed)

    const guest = await this.prisma.forGuest(facts.guestId, (tx) =>
      tx.guest.findUnique({
        where: { id: facts.guestId },
        select: {
          locale: true,
          pointsNotices: true,
          identities: { where: { provider: 'TELEGRAM' }, select: { externalId: true }, take: 1 },
        },
      }),
    )

    if (guest?.pointsNotices === false) {
      await this.finish(tenantId, [...notices.keys()], 'MUTED')
      return 0
    }

    const lang = specialLang(guest?.locale ?? 'ru')
    const fresh = facts.entries.filter((entry) => {
      const notice = notices.get(entry.noticeId)
      const limit = isReferralShare(entry) ? DIGEST_STALE_MS : STALE_MS
      return notice !== undefined && now.getTime() - notice.createdAt.getTime() <= limit
    })
    const composed = composePoints(fresh, lang)
    const balance = balanceLine(facts.balance, facts.network, lang)
    const messages: PointsMessage[] = [
      ...composed.messages.map((message) => ({ ...message, text: `${message.text}\n${balance}` })),
      ...(await this.giftMessages(tenantId, facts, lang, now)),
      ...visitMessages(facts.visit, notices, lang, now),
    ]

    // Всё, что в сообщения не вошло: устарело, отменено, подарок уже погашен.
    const told = new Set(messages.flatMap((message) => message.noticeIds))
    await this.finish(
      tenantId,
      [...notices.keys()].filter((id) => !told.has(id)),
      'STALE',
    )

    const wake = nightEnd(now, facts.venue.timezone)
    let sent = 0
    // По очереди: гость читает их в том порядке, в каком всё случилось.
    for (const message of messages) {
      const quiet = wake !== null && !message.awaited
      const outcome = await this.notifier.send({
        guestId: facts.guestId,
        chatId: guest?.identities[0]?.externalId ?? null,
        title: facts.venue.brandName,
        text: message.text,
        // Пишет общий бот: без имени заведения гость не поймёт, где это.
        telegramText: `${facts.venue.brandName}\n${message.text}`,
        path: `/?venue=${tenantId}`,
        button: OPEN_CARD[lang],
        quiet,
      })
      const ids = [...message.noticeIds]
      const attempts = Math.max(...ids.map((id) => notices.get(id)?.attempts ?? 0))

      if (outcome === 'NO_CHANNEL' && quiet) {
        // Telegram нет, а на телефон ночью не шлём: утром попробуем снова.
        await this.prisma.forTenant(tenantId, (tx) =>
          tx.guestPointsNotice.updateMany({
            where: { id: { in: ids } },
            data: { nextAt: wake, attempts: 0 },
          }),
        )
      } else if (outcome !== 'RETRY') {
        await this.finish(tenantId, ids, outcome)
        sent += outcome === 'SENT' ? 1 : 0
      } else if (attempts >= MAX_ATTEMPTS) {
        await this.finish(tenantId, ids, 'FAILED')
      }
    }

    return sent
  }

  /** Всё, что нужно словам: записи, подарки, баланс и имена заведений — под контуром заведения. */
  private async read(tenantId: string, guestId: string, claimed: readonly ClaimedNotice[]) {
    const byEntry = new Map(claimed.map((notice) => [notice.entryId, notice.id]))
    const byGrant = new Map(claimed.map((notice) => [notice.grantId, notice.id]))
    const idsIn = (map: Map<string | null, string>): string[] =>
      [...map.keys()].filter((id) => id !== null)

    return this.prisma.forTenant(tenantId, async (tx) => {
      const rows = await tx.ledgerEntry.findMany({
        where: { id: { in: idsIn(byEntry) } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          type: true,
          amount: true,
          refType: true,
          refId: true,
          idempotencyKey: true,
          reversalOfId: true,
          reversalOf: { select: { type: true, refType: true, idempotencyKey: true } },
        },
      })
      const grants = await tx.offerGrant.findMany({
        where: { id: { in: idsIn(byGrant) } },
        select: {
          id: true,
          state: true,
          nonce: true,
          expiresAt: true,
          offer: { select: { i18n: true, reward: true } },
        },
      })
      const venue: Venue | null = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { brandName: true, timezone: true },
      })
      if (venue === null) {
        throw new Error('Заведение не найдено')
      }

      // Карты гостя могли склеить, пока сообщение ждало: пишем тому, кто с картой ходит.
      let member = await tx.membership.findFirst({
        where: { tenantId, guestId },
        select: { id: true, guestId: true, mergedIntoId: true },
      })
      for (let hop = 0; member !== null && member.mergedIntoId !== null && hop < 5; hop += 1) {
        member = await tx.membership.findFirst({
          where: { tenantId, id: member.mergedIntoId },
          select: { id: true, guestId: true, mergedIntoId: true },
        })
      }
      // Отметки в карточке посещений. Функция claim_points_notices о них не знает — строки
      // без записи и без подарка дочитываем здесь.
      const visitIds = claimed.flatMap((notice) =>
        notice.entryId === null && notice.grantId === null ? [notice.id] : [],
      )
      const visit =
        visitIds.length === 0 || member === null
          ? null
          : await this.readVisit(tx, tenantId, member.id, visitIds)

      const network = await tx.$queryRaw<Array<{ brandName: string }>>`
        SELECT "brandName" FROM points_network_venues()
      `

      return {
        guestId: member?.guestId ?? guestId,
        venue,
        visit,
        balance: member === null ? 0 : await membershipPoints(tx, tenantId, member.id),
        network: network.map((row) => row.brandName),
        entries: rows.map(({ reversalOf, ...row }): NoticeEntry => ({
          ...row,
          refType: row.refType as NoticeEntry['refType'],
          reversed:
            reversalOf === null
              ? null
              : {
                  ...reversalOf,
                  refType: reversalOf.refType as NoticeEntry['refType'],
                },
          noticeId: byEntry.get(row.id) ?? '',
        })),
        grants: grants.map((grant) => ({ ...grant, noticeId: byGrant.get(grant.id) ?? '' })),
      }
    })
  }

  private async readVisit(
    tx: Prisma.TransactionClient,
    tenantId: string,
    membershipId: string,
    noticeIds: readonly string[],
  ) {
    const rows = await tx.guestPointsNotice.findMany({
      where: { id: { in: [...noticeIds] } },
      select: {
        id: true,
        visitMark: {
          select: {
            item: true,
            voidedAt: true,
            gift: { select: { id: true, state: true, item: true } },
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
    const card = await tx.visitCard.findUnique({ where: { tenantId } })

    return card === null
      ? null
      : { rows, state: await this.visits.state(tx, visitSettings(card), membershipId) }
  }

  private async giftMessages(
    tenantId: string,
    facts: Awaited<ReturnType<PointsNoticeService['read']>>,
    lang: SpecialLang,
    now: Date,
  ): Promise<PointsMessage[]> {
    const live = facts.grants.filter((grant) => grant.state === 'ISSUED' && grant.expiresAt > now)
    if (live.length === 0) {
      return []
    }
    const posLinked = await posLinkedTenants(this.prisma, [tenantId])

    return live.map((grant) => ({
      noticeIds: [grant.noticeId],
      awaited: false,
      text: giftText(
        {
          title: offerTitle(grant.offer.i18n, lang),
          until: dateWords(localTime(grant.expiresAt, facts.venue.timezone).day, lang),
          birthday: grant.nonce.startsWith(BIRTHDAY_KEY_PREFIX),
          tillRedeems: tillRedeemsCode(
            posLinked,
            tenantId,
            grant.nonce,
            getEnv().posTillRedeemsCodes && tillGiftOf(grant.offer.reward) !== null,
          ),
        },
        lang,
      ),
    }))
  }

  /** Гость, на котором отправка падает раз за разом, не должен крутиться вечно. */
  private async giveUp(notices: readonly ClaimedNotice[]): Promise<void> {
    const spent = notices.filter((notice) => notice.attempts >= MAX_ATTEMPTS)
    const tenantId = spent[0]?.tenantId
    if (tenantId === undefined) {
      return
    }
    await this.finish(
      tenantId,
      spent.map((notice) => notice.id),
      'FAILED',
    ).catch(() => undefined)
  }

  private async finish(tenantId: string, ids: readonly string[], outcome: Outcome): Promise<void> {
    if (ids.length === 0) {
      return
    }
    await this.prisma.forTenant(tenantId, (tx) =>
      tx.guestPointsNotice.updateMany({
        where: { id: { in: [...ids] } },
        data: { doneAt: new Date(), outcome },
      }),
    )
  }
}
