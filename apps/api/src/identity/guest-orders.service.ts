import { Injectable } from '@nestjs/common'
import { GuestOrderItem, orderUrlFrom, ProgramConfig } from '@positive/contracts'
import type { GuestOrders, GuestOrdersQuery } from '@positive/contracts'
import { z } from 'zod'

import { PrismaService } from '../core/prisma.service'

import { currentGuestId } from './current-guest'

/**
 * «Мои заказы» — по всем заведениям гостя, свежие сверху. docs/02, раздел 5.6.12.
 *
 * Границу держит база: политика `guest_orders` отдаёт гостю только его строки. На одну
 * запись больше, чем просили, — так узнаём, есть ли что показывать дальше.
 */
@Injectable()
export class GuestOrdersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: GuestOrdersQuery): Promise<GuestOrders> {
    const guestId = currentGuestId()
    const rows = await this.prisma.forGuest(guestId, (tx) =>
      tx.guestOrder.findMany({
        where: { guestId },
        orderBy: [{ placedAt: 'desc' }, { id: 'desc' }],
        skip: query.offset,
        take: query.limit + 1,
        include: { tenant: { select: { brandName: true, settings: true } } },
      }),
    )

    return {
      items: rows.slice(0, query.limit).map((row) => {
        const program = ProgramConfig.safeParse(row.tenant.settings)
        const items = z.array(GuestOrderItem).safeParse(row.items)
        return {
          id: row.id,
          tenantId: row.tenantId,
          venue: row.tenant.brandName,
          orderUrl: orderUrlFrom(program.success ? program.data.ordering : null),
          number: row.number,
          status: row.status,
          needsReply: row.needsReply,
          paid: row.paid,
          total: row.total,
          items: items.success ? items.data : [],
          service: row.service,
          prepMinutes: row.prepMinutes,
          placedAt: row.placedAt.toISOString(),
          dueAt: row.dueAt?.toISOString() ?? null,
        }
      }),
      hasMore: rows.length > query.limit,
    }
  }
}
