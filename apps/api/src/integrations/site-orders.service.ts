import { Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common'
import type { GuestOrderStatus, SiteOrderInput } from '@positive/contracts'

import { hashSecret } from '../common/crypto/hash-secret'
import { PrismaService } from '../core/prisma.service'
import type { Prisma } from '../generated/prisma/client'
import { FRESH_ORDER, noticesFor } from '../identity/order-notice'
import type { OrderState } from '../identity/order-notice'

import { siteKeyFrom } from './site-key'

/** Старый заказ, присланный впервые (сайт догнал пропущенное), новостями не засыпаем. */
const NEWS_WINDOW_MS = 12 * 60 * 60 * 1000
/** Администратор пишет тремя сообщениями подряд — гостю хватит одного уведомления. */
const CHAT_PAUSE_MS = 3 * 60 * 1000

interface OrderMember {
  siteKeyId: string
  tenantId: string | null
  guestId: string | null
}

/**
 * Принимает снимок заказа от сайта. docs/02, раздел 5.6.12.
 *
 * Повтор и опоздавший вебхук безопасны: снимок с тем же или более ранним `asOf`
 * ничего не меняет. Новости гостю заводятся той же транзакцией, что и сам заказ.
 */
@Injectable()
export class SiteOrdersService {
  private readonly logger = new Logger(SiteOrdersService.name)

  constructor(private readonly prisma: PrismaService) {}

  async accept(authorization: string | undefined, input: SiteOrderInput): Promise<void> {
    const key = siteKeyFrom(authorization)
    const rows =
      key === null
        ? []
        : await this.prisma.$queryRaw<OrderMember[]>`
            SELECT * FROM site_order_member(${hashSecret(key)}::text, ${input.membershipId}::text)
          `
    const member = rows[0]
    if (member === undefined) {
      this.logger.warn('Заказ с сайта не принят: ключ не подошёл')
      throw new UnauthorizedException({
        error: { code: 'UNAUTHORIZED', message: 'Ключ сайта не принят' },
      })
    }

    const { tenantId, guestId, siteKeyId } = member
    if (tenantId === null || guestId === null) {
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Гость не найден в заведениях этого сайта' },
      })
    }

    await this.prisma.forTenant(tenantId, (tx) =>
      this.store(tx, { tenantId, guestId, siteKeyId }, input),
    )
  }

  private async store(
    tx: Prisma.TransactionClient,
    owner: { readonly tenantId: string; readonly guestId: string; readonly siteKeyId: string },
    input: SiteOrderInput,
  ): Promise<void> {
    // Два вебхука одного заказа приходят одновременно. Замок по номеру — потому что
    // у первого снимка строки ещё нет и блокировать нечего.
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${`site-order:${owner.siteKeyId}:${String(input.number)}`}, 0))
    `

    const before = await tx.guestOrder.findUnique({
      where: { siteKeyId_number: { siteKeyId: owner.siteKeyId, number: input.number } },
    })
    const asOf = new Date(input.asOf)
    if (before !== null && (before.guestId !== owner.guestId || before.asOf >= asOf)) {
      return
    }

    const after: OrderState = {
      status: input.status,
      needsReply: input.needsReply,
      paid: input.paid,
      staffMessageAt: input.staffMessageAt === null ? null : new Date(input.staffMessageAt),
    }
    const snapshot = {
      ...after,
      total: input.total,
      items: input.items,
      service: input.service,
      prepMinutes: input.prepMinutes,
      placedAt: new Date(input.placedAt),
      dueAt: input.dueAt === null ? null : new Date(input.dueAt),
      asOf,
    }
    const order =
      before === null
        ? await tx.guestOrder.create({ data: { ...owner, number: input.number, ...snapshot } })
        : await tx.guestOrder.update({ where: { id: before.id }, data: snapshot })

    if (before === null && Date.now() - snapshot.placedAt.getTime() > NEWS_WINDOW_MS) {
      return
    }

    const previous: OrderState =
      before === null ? FRESH_ORDER : { ...before, status: before.status as GuestOrderStatus }
    for (const kind of noticesFor(previous, after)) {
      if (kind === 'CHAT' && (await this.chattedJustNow(tx, order.id))) {
        continue
      }
      await tx.guestOrderNotice.create({
        data: { tenantId: owner.tenantId, guestId: owner.guestId, orderId: order.id, kind },
      })
    }
  }

  private async chattedJustNow(tx: Prisma.TransactionClient, orderId: string): Promise<boolean> {
    const recent = await tx.guestOrderNotice.count({
      where: { orderId, kind: 'CHAT', createdAt: { gt: new Date(Date.now() - CHAT_PAUSE_MS) } },
    })
    return recent > 0
  }
}
