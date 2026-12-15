import { Injectable, NotFoundException } from '@nestjs/common'
import { ORDER_TICKET_TTL_SECONDS, orderUrlFrom, ProgramConfig } from '@positive/contracts'
import type { OrderTicketIssued } from '@positive/contracts'

import { hashSecret } from '../common/crypto/hash-secret'
import { PrismaService } from '../core/prisma.service'

import { currentGuestId } from './current-guest'
import { newOrderTicket, withOrderTicket } from './order-ticket'

/**
 * Билет «Заказать»: адрес сайта заведения, по которому сайт узнаёт гостя.
 * docs/02, раздел 5.6.11. Обмен — `SiteOrderTicketService`.
 */
@Injectable()
export class OrderTicketService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Выдать билет гостю — участнику заведения с адресом «Заказать».
   *
   * 404 одинаковый для «не участник», «нет такого заведения» и «у заведения нет
   * сайта»: приложение во всех трёх случаях открывает голый адрес, как раньше.
   */
  async issue(tenantId: string): Promise<OrderTicketIssued> {
    const guestId = currentGuestId()
    const ticket = newOrderTicket()

    const url = await this.prisma.forGuest(guestId, async (tx) => {
      // Заведение — только то, где гость участник: иначе билет выдать некому.
      const tenant = await tx.tenant.findFirst({
        where: { id: tenantId, memberships: { some: { guestId } } },
        select: { settings: true },
      })
      if (tenant === null) {
        return null
      }

      const program = ProgramConfig.safeParse(tenant.settings ?? {})
      const orderUrl = orderUrlFrom(program.success ? program.data.ordering : null)

      if (orderUrl === null) {
        return null
      }

      // Живой билет у гостя в заведении — один: прежние гасятся, как у приглашения
      // в бота заведения. Нажимать «Заказать» можно сколько угодно — копиться нечему.
      await tx.orderTicket.updateMany({
        where: { tenantId, guestId, usedAt: null },
        data: { usedAt: new Date() },
      })

      await tx.orderTicket.create({
        data: {
          tenantId,
          guestId,
          ticketHash: hashSecret(ticket),
          expiresAt: new Date(Date.now() + ORDER_TICKET_TTL_SECONDS * 1000),
        },
      })

      return orderUrl
    })

    if (url === null) {
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'У заведения нет сайта для заказа' },
      })
    }

    return { url: withOrderTicket(url, ticket) }
  }
}
