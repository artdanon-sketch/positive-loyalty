import { Injectable, Logger } from '@nestjs/common'
import { specialIssuedText, specialLang, specialReminderText } from '@positive/contracts'
import type { SpecialContext, SpecialLang } from '@positive/contracts'

import { specialOf } from '../core/offer-grant.service'
import type { OfferNoticeKind } from '../core/offer-grant.service'
import { PrismaService } from '../core/prisma.service'

import { GuestNotifierService } from './guest-notifier.service'

/**
 * Сообщения о спецпредложениях: «спасибо, завтра скидка» сразу после чека и «сегодня
 * последний день». docs/02, раздел 5.3.1. Устроено как новости о заказах
 * (order-notice.service.ts): строка заводится вместе с кодом, шлёт разгребатель.
 *
 * ЭТО НЕ РАССЫЛКА, и в «не больше четырёх в месяц» не входит: сообщение — ответ на покупку
 * самого гостя. Кода в тексте нет: скидку кассир видит по карте, а код в переписке можно
 * переслать.
 */

const BATCH = 20
const MAX_ATTEMPTS = 5
/** «Спасибо за визит», пришедшее через сутки, хуже непришедшего. */
const ISSUED_STALE_MS = 24 * 60 * 60 * 1000
const GIFTS_PATH = '/gifts'

const OPEN: Readonly<Record<SpecialLang, string>> = {
  ru: 'Открыть карту',
  en: 'Open my card',
  th: 'เปิดบัตร',
}

interface ClaimedNotice {
  id: string
  tenantId: string
  guestId: string
  grantId: string
  kind: OfferNoticeKind
  attempts: number
  createdAt: Date
}

@Injectable()
export class OfferNoticeService {
  private readonly logger = new Logger(OfferNoticeService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifier: GuestNotifierService,
  ) {}

  /** Один проход: отправить созревшее. Возвращает, сколько сообщений разобрано. */
  async tick(now: Date = new Date()): Promise<number> {
    const claimed = await this.prisma.$queryRaw<ClaimedNotice[]>`
      SELECT * FROM claim_offer_notices(${BATCH}::int)
    `
    const done = await Promise.all(
      claimed.map(async (notice) => {
        try {
          return await this.handle(notice, now)
        } catch (error) {
          // Одно сломанное сообщение не задерживает остальные: оно вернётся само.
          this.logger.warn(
            `Сообщение о предложении ${notice.id} не отправлено: ${error instanceof Error ? error.message : String(error)}`,
          )
          return false
        }
      }),
    )

    return done.filter(Boolean).length
  }

  private async handle(notice: ClaimedNotice, now: Date): Promise<boolean> {
    const grant = await this.prisma.forTenant(notice.tenantId, (tx) =>
      tx.offerGrant.findUnique({
        where: { id: notice.grantId },
        select: {
          state: true,
          issuedAt: true,
          startsAt: true,
          expiresAt: true,
          offer: {
            select: {
              reward: true,
              partnershipTerm: { select: { triggerTenantId: true } },
            },
          },
          tenant: { select: { brandName: true, timezone: true } },
        },
      }),
    )
    const reward = grant === null ? null : specialOf(grant.offer.reward)

    // Чек отменили, скидку уже использовали или срок вышел — писать не о чем.
    if (
      grant === null ||
      reward === null ||
      grant.state !== 'ISSUED' ||
      grant.expiresAt <= now ||
      (notice.kind === 'ISSUED' && now.getTime() - notice.createdAt.getTime() > ISSUED_STALE_MS)
    ) {
      return this.finish(notice, 'STALE')
    }

    const guest = await this.prisma.forGuest(notice.guestId, (tx) =>
      tx.guest.findUnique({
        where: { id: notice.guestId },
        select: {
          locale: true,
          identities: { where: { provider: 'TELEGRAM' }, select: { externalId: true }, take: 1 },
        },
      }),
    )
    const lang = specialLang(guest?.locale ?? 'ru')
    const here = grant.tenant.brandName
    const buyerId = grant.offer.partnershipTerm?.triggerTenantId ?? null
    // «Купил в Kefir — скидка в ThaiNuki»: благодарит то заведение, где гость был.
    const bought = buyerId === null ? here : ((await this.brandOf(buyerId)) ?? here)
    const brand = notice.kind === 'ISSUED' ? bought : here
    const context: SpecialContext = {
      reward,
      period: { startsAt: grant.startsAt ?? grant.issuedAt, expiresAt: grant.expiresAt },
      venue: bought,
      ...(buyerId === null ? {} : { validIn: here }),
      timezone: grant.tenant.timezone,
      now,
      lang,
    }
    const text =
      notice.kind === 'ISSUED' ? specialIssuedText(context) : specialReminderText(context)

    const outcome = await this.notifier.send({
      guestId: notice.guestId,
      chatId: guest?.identities[0]?.externalId ?? null,
      title: brand,
      text,
      // Пишет общий бот: без имени заведения гость не поймёт, где скидка.
      telegramText: text.includes(brand) ? text : `${brand}\n${text}`,
      path: GIFTS_PATH,
      button: OPEN[lang],
    })

    if (outcome !== 'RETRY') {
      return this.finish(notice, outcome)
    }
    return notice.attempts >= MAX_ATTEMPTS ? this.finish(notice, 'FAILED') : false
  }

  private async brandOf(tenantId: string): Promise<string | null> {
    const tenant = await this.prisma.forTenant(tenantId, (tx) =>
      tx.tenant.findUnique({ where: { id: tenantId }, select: { brandName: true } }),
    )
    return tenant?.brandName ?? null
  }

  private async finish(
    notice: ClaimedNotice,
    outcome: 'SENT' | 'STALE' | 'NO_CHANNEL' | 'FAILED',
  ): Promise<boolean> {
    await this.prisma.forTenant(notice.tenantId, (tx) =>
      tx.offerGrantNotice.updateMany({
        where: { id: notice.id },
        data: { doneAt: new Date(), outcome },
      }),
    )
    return true
  }
}
