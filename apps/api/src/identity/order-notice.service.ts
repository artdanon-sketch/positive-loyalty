import { Injectable, Logger } from '@nestjs/common'
import type { GuestOrderService, GuestOrderStatus } from '@positive/contracts'

import { PrismaService } from '../core/prisma.service'

import { GuestNotifierService } from './guest-notifier.service'
import { isStale, noticeText, openOrdersLabel } from './order-notice'
import type { OrderNoticeKind } from './order-notice'

/**
 * Отправляет гостю новости о заказах: в Telegram И в приложение. docs/02, раздел 5.6.12.
 *
 * Владелец 15.12.2026: «уведомления должны поступать в приложение и Телеграм». Поэтому
 * оба канала сразу, а не «первый доступный», как у рассылок. Пишет общий бот
 * (@positive_loyalty_bot): он есть у каждого, кто вошёл через Telegram.
 *
 * Дошло хоть куда-то — готово. Не дошло — повтор через две минуты, до пяти раз.
 */

const BATCH = 20
const MAX_ATTEMPTS = 5
/** Экран, который открывает нажатие на уведомление. */
const ORDERS_PATH = '/orders'

interface ClaimedNotice {
  id: string
  tenantId: string
  guestId: string
  orderId: string
  kind: OrderNoticeKind
  attempts: number
  createdAt: Date
}

@Injectable()
export class OrderNoticeService {
  private readonly logger = new Logger(OrderNoticeService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifier: GuestNotifierService,
  ) {}

  /** Один проход: отправить созревшее. Возвращает, сколько новостей разобрано. */
  async tick(): Promise<number> {
    const claimed = await this.prisma.$queryRaw<ClaimedNotice[]>`
      SELECT * FROM claim_order_notices(${BATCH}::int)
    `
    // Гости — параллельно: медленный Telegram одного не держит остальных. Новости одного
    // гостя — по порядку: «готовим» не должно прийти после «курьер выехал».
    const byGuest = new Map<string, ClaimedNotice[]>()
    for (const notice of claimed.sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime())) {
      byGuest.set(notice.guestId, [...(byGuest.get(notice.guestId) ?? []), notice])
    }
    const counts = await Promise.all([...byGuest.values()].map((own) => this.sendInOrder(own)))
    return counts.reduce((sum, count) => sum + count, 0)
  }

  private async sendInOrder(own: readonly ClaimedNotice[]): Promise<number> {
    let done = 0
    for (const notice of own) {
      try {
        done += (await this.handle(notice)) ? 1 : 0
      } catch (error) {
        // Одна сломанная новость не должна задерживать остальные: она вернётся сама.
        this.logger.warn(
          `Новость о заказе ${notice.id} не отправлена: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
    return done
  }

  private async handle(notice: ClaimedNotice): Promise<boolean> {
    const order = await this.prisma.forTenant(notice.tenantId, (tx) =>
      tx.guestOrder.findUnique({
        where: { id: notice.orderId },
        select: {
          number: true,
          status: true,
          needsReply: true,
          paid: true,
          prepMinutes: true,
          service: true,
          staffMessageAt: true,
          tenant: { select: { brandName: true } },
        },
      }),
    )
    if (order === null) {
      return this.finish(notice, 'STALE')
    }

    const state = { ...order, status: order.status as GuestOrderStatus }
    if (isStale(notice.kind, state)) {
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
    const locale = guest?.locale ?? 'ru'
    const text = noticeText(
      notice.kind,
      {
        number: order.number,
        prepMinutes: order.prepMinutes,
        service: order.service as GuestOrderService | null,
      },
      locale,
    )

    const brand = order.tenant.brandName
    const outcome = await this.notifier.send({
      guestId: notice.guestId,
      chatId: guest?.identities[0]?.externalId ?? null,
      title: brand,
      text,
      telegramText: `${brand}\n${text}`,
      path: ORDERS_PATH,
      button: openOrdersLabel(locale),
    })

    if (outcome !== 'RETRY') {
      return this.finish(notice, outcome)
    }
    return notice.attempts >= MAX_ATTEMPTS ? this.finish(notice, 'FAILED') : false
  }

  private async finish(
    notice: ClaimedNotice,
    outcome: 'SENT' | 'STALE' | 'NO_CHANNEL' | 'FAILED',
  ): Promise<boolean> {
    await this.prisma.forTenant(notice.tenantId, (tx) =>
      tx.guestOrderNotice.updateMany({
        where: { id: notice.id },
        data: { doneAt: new Date(), outcome },
      }),
    )
    return true
  }
}
