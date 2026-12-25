import { GuestOrderItem } from '@positive/contracts'
import type { AdminGuestOrder } from '@positive/contracts'

import type { Prisma } from '../generated/prisma/client'

/**
 * Заказы гостя с сайта заведения — для карточки в бэк-офисе. Только здесь известно, что
 * гость ел: касса присылает сумму чека без состава.
 *
 * Состав — чужой JSON с сайта: незнакомая строка пропускается, а не роняет карточку.
 */
export const guestSiteOrders = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
  guestId: string,
  limit: number,
): Promise<AdminGuestOrder[]> => {
  const orders = await tx.guestOrder.findMany({
    where: { tenantId, guestId, status: { not: 'CANCELLED' } },
    orderBy: [{ placedAt: 'desc' }, { id: 'desc' }],
    take: limit,
    select: { id: true, number: true, total: true, items: true, placedAt: true },
  })

  return orders.map((order) => ({
    id: order.id,
    number: order.number,
    at: order.placedAt.toISOString(),
    total: order.total,
    items: (Array.isArray(order.items) ? order.items : []).flatMap((item) => {
      const parsed = GuestOrderItem.safeParse(item)
      return parsed.success ? [parsed.data] : []
    }),
  }))
}
