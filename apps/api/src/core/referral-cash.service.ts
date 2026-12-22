import { Injectable } from '@nestjs/common'

import { PrismaService } from './prisma.service'
import { isUniqueViolation } from './random-code'

/** Начисление пригласившему: процент с покупки друга или разовая награда за друга. */
export interface CashEarn {
  readonly membershipId: string
  readonly amount: number
  /** Тот же ключ, что получила бы запись баллов: `referral:…` или `referral-share:…`. */
  readonly idempotencyKey: string
  readonly friendMembershipId: string
  readonly receiptId?: string
}

export interface CashPayout {
  readonly membershipId: string
  readonly amount: number
  readonly comment: string
  readonly actorId: string | null
  readonly idempotencyKey: string
}

export type CashPayoutResult =
  | {
      readonly kind: 'done'
      readonly entryId: string
      readonly toPay: number
      readonly replayed: boolean
    }
  | { readonly kind: 'insufficient'; readonly toPay: number }
  | { readonly kind: 'key-reused' }

/**
 * Деньги за приглашённых друзей — у гостя, которому заведение выбрало награду
 * деньгами. docs/02, раздел 5.6.9 · таблица ReferralCashEntry.
 *
 * ЗЕРКАЛО ЖУРНАЛА БАЛЛОВ ПО КЛЮЧАМ. Начисление ложится сюда с тем же ключом, что
 * легло бы в LedgerEntry. Поэтому повтор чека не платит дважды и после того, как
 * заведение переключило гостю способ награды: ключ уже есть в одной из таблиц —
 * второй записи нет (`keyTaken`).
 *
 * ОТМЕНА ЧЕКА ПОСЛЕ ВЫПЛАТЫ УВОДИТ «К ВЫПЛАТЕ» В МИНУС — как баллы (решение
 * владельца 13.11.2026, docs/05, раздел 6.6): заведение не платит за покупку,
 * которой не было, и минус гасится следующими начислениями.
 */
@Injectable()
export class ReferralCashService {
  constructor(private readonly prisma: PrismaService) {}

  /** Ключ уже записан — баллами или деньгами. */
  async keyTaken(tenantId: string, idempotencyKey: string): Promise<boolean> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const [points, cash] = await Promise.all([
        tx.ledgerEntry.findUnique({ where: { idempotencyKey }, select: { id: true } }),
        tx.referralCashEntry.findUnique({ where: { idempotencyKey }, select: { id: true } }),
      ])
      return points !== null || cash !== null
    })
  }

  /** Начислить деньги. Повтор с тем же ключом ничего не меняет. */
  async earn(tenantId: string, input: CashEarn): Promise<void> {
    if (input.amount <= 0) {
      return
    }

    try {
      await this.prisma.forTenant(tenantId, async (tx) =>
        tx.referralCashEntry.create({
          data: {
            tenantId,
            membershipId: input.membershipId,
            type: 'EARN',
            amount: input.amount,
            idempotencyKey: input.idempotencyKey,
            friendMembershipId: input.friendMembershipId,
            receiptId: input.receiptId ?? null,
          },
        }),
      )
    } catch (error) {
      // Касса и вебхук одного чека пришли одновременно: первый записал.
      if (!isUniqueViolation(error)) {
        throw error
      }
    }
  }

  /** Отмена чека друга: забрать деньги, начисленные с этого чека, у всех кругов. */
  async takeBack(tenantId: string, keyPrefix: string, receiptId: string): Promise<void> {
    const earned = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.referralCashEntry.findMany({
        where: {
          tenantId,
          type: 'EARN',
          receiptId,
          idempotencyKey: { startsWith: keyPrefix },
          reversedBy: { is: null },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    )

    for (const entry of earned) {
      try {
        await this.prisma.forTenant(tenantId, async (tx) =>
          tx.referralCashEntry.create({
            data: {
              tenantId,
              membershipId: entry.membershipId,
              type: 'REVERSAL',
              amount: -entry.amount,
              idempotencyKey: `${entry.idempotencyKey}:void`,
              friendMembershipId: entry.friendMembershipId,
              receiptId: entry.receiptId,
              reversalOfId: entry.id,
            },
          }),
        )
      } catch (error) {
        if (!isUniqueViolation(error)) {
          throw error
        }
      }
    }
  }

  /**
   * Частичный возврат чека друга: уменьшить деньги пригласившим пропорционально возвращённым деньгам.
   * Накопленно и идемпотентно, как уменьшение начисления самому гостю (`partOfEarned`) и блогеру
   * (`refundFromCommit`): цель уменьшения — доля от исходного, ключ содержит цель, повтор не задваивает.
   * Полную отмену чека по-прежнему делает `takeBack` (это путь отмены, а не частичного возврата).
   */
  async refundPart(
    tenantId: string,
    keyPrefix: string,
    receiptId: string,
    money: number,
    basis: number,
  ): Promise<void> {
    if (money <= 0 || basis <= 0) {
      return
    }

    const earned = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.referralCashEntry.findMany({
        where: { tenantId, type: 'EARN', receiptId, idempotencyKey: { startsWith: keyPrefix } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    )

    for (const entry of earned) {
      const target = Math.floor((entry.amount * Math.min(money, basis)) / basis)

      if (target <= 0) {
        continue
      }

      const partKeyPrefix = `${entry.idempotencyKey}:part:`
      const prior = await this.prisma.forTenant(tenantId, async (tx) =>
        tx.referralCashEntry.aggregate({
          where: {
            tenantId,
            type: 'REVERSAL',
            receiptId,
            idempotencyKey: { startsWith: partKeyPrefix },
          },
          _sum: { amount: true },
        }),
      )
      const already = -(prior._sum.amount ?? 0)
      const delta = target - already

      if (delta <= 0) {
        continue
      }

      try {
        await this.prisma.forTenant(tenantId, async (tx) =>
          tx.referralCashEntry.create({
            data: {
              tenantId,
              membershipId: entry.membershipId,
              type: 'REVERSAL',
              amount: -delta,
              idempotencyKey: `${partKeyPrefix}${String(target)}`,
              friendMembershipId: entry.friendMembershipId,
              receiptId: entry.receiptId,
            },
          }),
        )
      } catch (error) {
        // Два досыла одного возврата (сразу и из очереди) целятся в один ключ: второй не нужен.
        if (!isUniqueViolation(error)) {
          throw error
        }
      }
    }
  }

  /** К выплате: сумма всех строк гостя. */
  async toPay(tenantId: string, membershipId: string): Promise<number> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const sum = await tx.referralCashEntry.aggregate({
        where: { tenantId, membershipId },
        _sum: { amount: true },
      })
      return sum._sum.amount ?? 0
    })
  }

  /**
   * «Выплачено». Под блокировкой участия: два нажатия с разных устройств не
   * выплатят одну сумму дважды — второе увидит уже уменьшенный остаток.
   */
  async payout(tenantId: string, input: CashPayout): Promise<CashPayoutResult> {
    try {
      return await this.prisma.forTenant(tenantId, async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Membership" WHERE "id" = ${input.membershipId} AND "tenantId" = ${tenantId} FOR UPDATE`

        const sumOf = async (): Promise<number> => {
          const sum = await tx.referralCashEntry.aggregate({
            where: { tenantId, membershipId: input.membershipId },
            _sum: { amount: true },
          })
          return sum._sum.amount ?? 0
        }

        const existing = await tx.referralCashEntry.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        })

        if (existing !== null) {
          if (
            existing.type !== 'PAYOUT' ||
            existing.membershipId !== input.membershipId ||
            existing.amount !== -input.amount
          ) {
            return { kind: 'key-reused' as const }
          }
          return {
            kind: 'done' as const,
            entryId: existing.id,
            toPay: await sumOf(),
            replayed: true,
          }
        }

        const before = await sumOf()

        if (input.amount > before) {
          return { kind: 'insufficient' as const, toPay: before }
        }

        const entry = await tx.referralCashEntry.create({
          data: {
            tenantId,
            membershipId: input.membershipId,
            type: 'PAYOUT',
            amount: -input.amount,
            idempotencyKey: input.idempotencyKey,
            actorId: input.actorId,
            comment: input.comment,
          },
        })

        return {
          kind: 'done' as const,
          entryId: entry.id,
          toPay: before - input.amount,
          replayed: false,
        }
      })
    } catch (error) {
      // Гонка одного ключа: вторая транзакция упёрлась в уникальность — ответ как у повтора.
      if (isUniqueViolation(error)) {
        return this.payout(tenantId, input)
      }
      throw error
    }
  }
}
