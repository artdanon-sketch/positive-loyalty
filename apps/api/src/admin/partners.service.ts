import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { bpToPct } from '@positive/contracts'
import type { AdminPartnerList, PartnerPayoutInput, PartnerPayoutResult } from '@positive/contracts'

import { TenantContext } from '../common/tenant/tenant-context'
import { AuditService } from '../core/audit.service'
import { PartnerService } from '../core/partner.service'
import { PrismaService } from '../core/prisma.service'

/**
 * Отчёт «Партнёры» в бэк-офисе: блогеры, их гости, заказы, деньги и «Выплачено».
 * docs/02, раздел 5.6.13 · docs/03.
 *
 * Блогеров заводит POSitive (POSik → «Новый блогер»), здесь их не создают и не
 * правят: иначе ставка в двух местах разойдётся. Здесь — цифры и выплата.
 */
@Injectable()
export class PartnersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly partners: PartnerService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<AdminPartnerList> {
    const { tenantId } = TenantContext.getOrThrow()

    const rows = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.partner.findMany({
        where: { tenantId },
        orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          name: true,
          promoCode: true,
          isActive: true,
          membershipId: true,
          pctBp: true,
          firstOrderFixed: true,
          months: true,
          cap: true,
          payout: true,
          holdDays: true,
        },
      }),
    )

    const totals = await this.partners.totals(
      tenantId,
      rows.map((row) => row.id),
    )

    return {
      items: rows.map((row) => {
        const own = totals.get(row.id)

        if (own === undefined) {
          throw new Error('Итоги блогера не посчитались — это ошибка логики')
        }

        return {
          id: row.id,
          name: row.name,
          promoCode: row.promoCode,
          isActive: row.isActive,
          linked: row.membershipId !== null,
          pct: bpToPct(row.pctBp),
          firstOrderFixed: row.firstOrderFixed,
          months: row.months,
          cap: row.cap,
          payout: row.payout === 'POINTS' ? 'points' : 'money',
          holdDays: row.holdDays,
          totals: own,
        }
      }),
    }
  }

  async payout(
    partnerId: string,
    input: PartnerPayoutInput,
    idempotencyKey: string,
  ): Promise<PartnerPayoutResult> {
    const { tenantId, actorId, requestId } = TenantContext.getOrThrow()

    const outcome = await this.partners.payout(tenantId, partnerId, {
      amount: input.amount,
      comment: input.comment,
      actorId,
      idempotencyKey,
    })

    switch (outcome.kind) {
      case 'not-found':
        throw new NotFoundException({
          error: { code: 'PARTNER_NOT_FOUND', message: 'Блогера нет в этом заведении' },
        })
      case 'insufficient':
        throw new ConflictException({
          error: {
            code: 'INSUFFICIENT_PARTNER_DUE',
            message: 'Больше, чем к выплате',
            details: { due: outcome.due },
          },
        })
      case 'key-reused':
        throw new ConflictException({
          error: {
            code: 'IDEMPOTENCY_KEY_REUSED',
            message: 'Этот ключ повтора уже использован для другой выплаты',
          },
        })
      case 'no-membership':
        throw new ConflictException({
          error: {
            code: 'PARTNER_NOT_LINKED',
            message: 'Блогер ещё не открыл приглашение — баллы положить некуда',
          },
        })
      case 'done':
        break
    }

    if (!outcome.replayed) {
      await this.audit.write({
        action: 'PARTNER_PAID',
        actorType: 'OWNER',
        actorId,
        tenantId,
        entityType: 'Partner',
        entityId: partnerId,
        newValue: { amount: input.amount, comment: input.comment, entryId: outcome.entryId },
        requestId,
      })
    }

    return { entryId: outcome.entryId, due: outcome.due, replayed: outcome.replayed }
  }
}
