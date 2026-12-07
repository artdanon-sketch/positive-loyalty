import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import type {
  AdminReferralCash,
  ReferralPayoutInput,
  ReferralPayoutResult,
  ReferralRewardMode,
} from '@positive/contracts'

import { TenantContext } from '../common/tenant/tenant-context'
import { AuditService } from '../core/audit.service'
import { PrismaService } from '../core/prisma.service'
import { ReferralCashService } from '../core/referral-cash.service'
import { ReferralEarningsService } from '../core/referral-earnings.service'

/**
 * Награда за друзей в карточке гостя: способ и выплаты. docs/02, раздел 5.6.9.
 *
 * Владелец 07.12.2026: «и так и так, в зависимости кому что я выберу» — кому-то
 * баллы, кому-то деньги. Способ меняется только вперёд: уже начисленное остаётся
 * там, где легло (баллы — на карте, деньги — к выплате).
 *
 * ВЫПЛАТУ ДЕЛАЕТ ЗАВЕДЕНИЕ, А НЕ МЫ: деньги отдают наличными или переводом,
 * здесь — только отметка «Выплачено» с комментарием, как выплатили. Больше, чем
 * к выплате, отметить нельзя — 409, а не тихий минус.
 */
@Injectable()
export class GuestReferralCashService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cash: ReferralCashService,
    private readonly earnings: ReferralEarningsService,
    private readonly audit: AuditService,
  ) {}

  async get(guestId: string): Promise<AdminReferralCash> {
    const { tenantId } = TenantContext.getOrThrow()
    const membershipId = await this.membershipOf(tenantId, guestId)
    const summary = await this.earnings.summary(tenantId, membershipId)

    return {
      mode: summary.mode,
      earned: summary.earned,
      toPay: summary.toPay,
      paidOut: summary.paidOut,
      history: summary.history,
    }
  }

  async setMode(guestId: string, mode: ReferralRewardMode): Promise<AdminReferralCash> {
    const { tenantId, actorId, requestId } = TenantContext.getOrThrow()

    const change = await this.prisma.forTenant(tenantId, async (tx) => {
      const before = await tx.membership.findFirst({
        where: { guestId, tenantId },
        select: { id: true, referralRewardMode: true },
      })

      if (before === null) {
        return null
      }

      if (before.referralRewardMode !== mode) {
        await tx.membership.update({
          where: { id: before.id },
          data: { referralRewardMode: mode },
        })
      }

      return before
    })

    if (change === null) {
      throw notFound()
    }

    if (change.referralRewardMode !== mode) {
      await this.audit.write({
        action: 'REFERRAL_REWARD_MODE_CHANGED',
        actorType: 'OWNER',
        actorId,
        tenantId,
        entityType: 'Membership',
        entityId: change.id,
        oldValue: { mode: change.referralRewardMode },
        newValue: { mode, guestId },
        requestId,
      })
    }

    return this.get(guestId)
  }

  async payout(
    guestId: string,
    input: ReferralPayoutInput,
    idempotencyKey: string,
  ): Promise<ReferralPayoutResult> {
    const { tenantId, actorId, requestId } = TenantContext.getOrThrow()
    const membershipId = await this.membershipOf(tenantId, guestId)

    const result = await this.cash.payout(tenantId, {
      membershipId,
      amount: input.amount,
      comment: input.comment,
      actorId,
      // Заведение в ключе — как у ручной правки баллов: чужой ключ не столкнётся.
      idempotencyKey: `referral-payout:${tenantId}:${idempotencyKey}`,
    })

    if (result.kind === 'insufficient') {
      throw new ConflictException({
        error: {
          code: 'INSUFFICIENT_REFERRAL_CASH',
          message: 'Выплатить больше, чем начислено к выплате, нельзя',
          details: { toPay: result.toPay },
        },
      })
    }

    if (result.kind === 'key-reused') {
      throw new ConflictException({
        error: {
          code: 'IDEMPOTENCY_KEY_REUSED',
          message: 'Этим ключом уже сделана другая операция',
        },
      })
    }

    if (!result.replayed) {
      await this.audit.write({
        action: 'REFERRAL_CASH_PAID',
        actorType: 'OWNER',
        actorId,
        tenantId,
        entityType: 'ReferralCashEntry',
        entityId: result.entryId,
        oldValue: { toPay: result.toPay + input.amount },
        newValue: { toPay: result.toPay, amount: input.amount, guestId },
        reason: input.comment,
        requestId,
      })
    }

    return {
      entryId: result.entryId,
      amount: input.amount,
      toPay: result.toPay,
      replayed: result.replayed,
    }
  }

  private async membershipOf(tenantId: string, guestId: string): Promise<string> {
    const membership = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.membership.findFirst({ where: { guestId, tenantId }, select: { id: true } }),
    )

    if (membership === null) {
      throw notFound()
    }

    return membership.id
  }
}

const notFound = (): NotFoundException =>
  new NotFoundException({ error: { code: 'NOT_FOUND', message: 'Гость не найден' } })
