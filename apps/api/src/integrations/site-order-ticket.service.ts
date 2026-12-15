import { Injectable, Logger, UnauthorizedException } from '@nestjs/common'
import type { RedeemedOrderTicket } from '@positive/contracts'

import { PrismaService } from '../core/prisma.service'

import { siteKeyFrom } from './site-key'
import { hashSecret } from '../common/crypto/hash-secret'

interface RedeemRow {
  membershipId: string
  name: string | null
  phone: string | null
  locale: string
  venueId: string
  venueName: string
}

/**
 * Обмен билета «Заказать» на гостя — для сайта заведения. docs/02, раздел 5.6.11.
 *
 * ЛЮБОЙ ОТКАЗ — ОДИН 401 БЕЗ ПРИЧИНЫ. Нет ключа, ключ чужой или отозван, билета
 * нет, он просрочен, использован или выписан другому заведению — снаружи всё
 * выглядит одинаково: различать причины значит помогать подбирать.
 *
 * Вся проверка и отметка «использован» — одна функция базы `redeem_order_ticket`
 * (SECURITY DEFINER): ключ сайта роли приложения не виден вовсе, а повтор и
 * гонку двух обменов ловит UPDATE … WHERE "usedAt" IS NULL.
 */
@Injectable()
export class SiteOrderTicketService {
  private readonly logger = new Logger(SiteOrderTicketService.name)

  constructor(private readonly prisma: PrismaService) {}

  async redeem(authorization: string | undefined, ticket: string): Promise<RedeemedOrderTicket> {
    const key = siteKeyFrom(authorization)
    if (key === null) {
      throw this.rejected('нет ключа сайта или он не той формы')
    }

    const rows = await this.prisma.$queryRaw<RedeemRow[]>`
      SELECT * FROM redeem_order_ticket(${hashSecret(key)}::text, ${hashSecret(ticket)}::text)
    `
    const row = rows[0]
    if (row === undefined) {
      throw this.rejected('ключ или билет не подошли')
    }

    return {
      membershipId: row.membershipId,
      name: row.name,
      phone: row.phone,
      locale: row.locale,
      venue: { id: row.venueId, name: row.venueName },
    }
  }

  private rejected(reason: string): UnauthorizedException {
    this.logger.warn(`Билет «Заказать» не обменян: ${reason}`)
    return new UnauthorizedException({
      error: { code: 'UNAUTHORIZED', message: 'Билет не принят' },
    })
  }
}
