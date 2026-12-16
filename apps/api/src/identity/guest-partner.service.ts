import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { bpToPct } from '@positive/contracts'
import type { GuestPartner, PartnerClaimResult } from '@positive/contracts'

import { getEnv } from '../common/config/env'
import { AuditService } from '../core/audit.service'
import { PartnerService } from '../core/partner.service'
import { PrismaService } from '../core/prisma.service'
import { isUniqueViolation } from '../core/random-code'
import { claimTokenHash } from '../core/partner-claim'

import { currentGuestId } from './current-guest'

const PARTNER_NOT_FOUND = {
  error: { code: 'PARTNER_NOT_FOUND', message: 'Вы не партнёр этого заведения' },
}

const CLAIM_NOT_FOUND = {
  error: { code: 'CLAIM_NOT_FOUND', message: 'Приглашение не найдено или уже использовано' },
}

/**
 * «Я партнёр» в карте гостя и одноразовое приглашение блогеру.
 * docs/02, раздел 2.15 · контракт POSitive ↔ Loyalty, ответ 16.12 пункт 1.
 *
 * ПРИГЛАШЕНИЕ ОДНОРАЗОВОЕ. Ссылку блогеру шлёт POSitive; открыл и вошёл — его
 * участие становится участием блогера, хеш приглашения стирается. Второй гость,
 * которому переслали ссылку, получит «не найдено».
 *
 * Не участник заведения — становится участником: блогер пришёл не по чужой
 * ссылке, поэтому ни источника, ни пригласившего у его участия нет.
 */
@Injectable()
export class GuestPartnerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly partners: PartnerService,
    private readonly audit: AuditService,
  ) {}

  async mine(tenantId: string): Promise<GuestPartner> {
    const guestId = currentGuestId()
    const own = await this.prisma.forGuest(guestId, async (tx) =>
      tx.membership.findFirst({ where: { guestId, tenantId }, select: { id: true } }),
    )

    if (own === null) {
      throw new NotFoundException(PARTNER_NOT_FOUND)
    }

    const partner = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.partner.findFirst({
        where: { tenantId, membershipId: own.id },
        select: {
          id: true,
          name: true,
          promoCode: true,
          isActive: true,
          pctBp: true,
          firstOrderFixed: true,
          months: true,
          payout: true,
          holdDays: true,
          channel: { select: { code: true } },
        },
      }),
    )

    if (partner === null) {
      throw new NotFoundException(PARTNER_NOT_FOUND)
    }

    const totals = (await this.partners.totals(tenantId, [partner.id])).get(partner.id)

    if (totals === undefined) {
      throw new Error('Итоги блогера не посчитались — это ошибка логики')
    }

    const base = getEnv().guestAppUrl

    return {
      tenantId,
      name: partner.name,
      promoCode: partner.promoCode,
      isActive: partner.isActive,
      joinUrl:
        base === ''
          ? ''
          : `${base}/?venue=${encodeURIComponent(tenantId)}&src=${encodeURIComponent(partner.channel.code)}`,
      pct: bpToPct(partner.pctBp),
      firstOrderFixed: partner.firstOrderFixed,
      months: partner.months,
      payout: partner.payout === 'POINTS' ? 'points' : 'money',
      holdDays: partner.holdDays,
      totals,
    }
  }

  async claim(tenantId: string, token: string): Promise<PartnerClaimResult> {
    const guestId = currentGuestId()

    try {
      return await this.bind(tenantId, guestId, token)
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error
      }
      // Вторая вкладка успела вступить первой — участие есть, привязываем его.
      return this.bind(tenantId, guestId, token)
    }
  }

  private async bind(
    tenantId: string,
    guestId: string,
    token: string,
  ): Promise<PartnerClaimResult> {
    const result = await this.prisma.forTenant(tenantId, async (tx) => {
      const partner = await tx.partner.findFirst({
        where: { tenantId, claimTokenHash: claimTokenHash(token), membershipId: null },
        select: { id: true, promoCode: true, tenant: { select: { brandName: true } } },
      })

      if (partner === null) {
        throw new NotFoundException(CLAIM_NOT_FOUND)
      }

      const membership =
        (await tx.membership.findFirst({
          where: { tenantId, guestId },
          select: { id: true, partner: { select: { id: true } } },
        })) ??
        (await tx.membership.create({
          data: { tenantId, guestId, source: 'ORGANIC' },
          select: { id: true, partner: { select: { id: true } } },
        }))

      if (membership.partner !== null) {
        throw new ConflictException({
          error: {
            code: 'ALREADY_PARTNER',
            message: 'Вы уже партнёр этого заведения с другим промокодом',
          },
        })
      }

      const bound = await tx.partner.updateMany({
        where: { id: partner.id, membershipId: null },
        data: { membershipId: membership.id, claimTokenHash: null, claimedAt: new Date() },
      })

      if (bound.count === 0) {
        throw new NotFoundException(CLAIM_NOT_FOUND)
      }

      return {
        partnerId: partner.id,
        membershipId: membership.id,
        reply: { tenantId, brandName: partner.tenant.brandName, promoCode: partner.promoCode },
      }
    })

    await this.audit.write({
      action: 'PARTNER_CLAIMED',
      actorType: 'GUEST',
      actorId: guestId,
      tenantId,
      entityType: 'Partner',
      entityId: result.partnerId,
      newValue: { membershipId: result.membershipId },
    })

    return result.reply
  }
}
