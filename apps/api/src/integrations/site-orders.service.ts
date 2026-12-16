import { Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common'
import type { SiteOrderInput } from '@positive/contracts'

import { hashSecret } from '../common/crypto/hash-secret'
import { PrismaService } from '../core/prisma.service'
import { GuestOrderStore } from '../identity/guest-order.store'

import { siteKeyFrom } from './site-key'

interface OrderMember {
  siteKeyId: string
  tenantId: string | null
  guestId: string | null
}

/**
 * Принимает снимок заказа от сайта: чей ключ и чей гость. docs/02, раздел 5.6.12.
 * Что с заказом делать дальше, знает `GuestOrderStore`.
 */
@Injectable()
export class SiteOrdersService {
  private readonly logger = new Logger(SiteOrdersService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: GuestOrderStore,
  ) {}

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

    await this.orders.save({ tenantId, guestId, siteKeyId }, input)
  }
}
