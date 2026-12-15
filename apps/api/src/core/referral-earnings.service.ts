import { Injectable } from '@nestjs/common'
import type {
  AdminReferralCashEntry,
  GuestReferralFriend,
  ReferralRewardMode,
} from '@positive/contracts'
import { REFERRAL_CASH_HISTORY_MAX, REFERRAL_FRIENDS_LIST_MAX } from '@positive/contracts'

import { PrismaService } from './prisma.service'
import { RECENT_DAYS, earnedFrom, shortName, sumOf, sumSince } from './referral-earnings'
import type { EarnRow } from './referral-earnings'

export interface EarningsSummary {
  readonly mode: ReferralRewardMode
  readonly earned: number
  readonly earnedRecent: number
  readonly toPay: number
  readonly paidOut: number
  readonly friendsTotal: number
  readonly friends: GuestReferralFriend[]
  readonly history: AdminReferralCashEntry[]
}

/**
 * Сколько гость заработал на друзьях — баллами и деньгами вместе. docs/02,
 * раздел 5.6.9. Одна сводка на приложение гостя и карточку в бэк-офисе.
 *
 * Читает тенантным контуром: друзья — чужие гости, гостевой контур их не отдаёт.
 * Вызывающий отвечает за то, что `membershipId` — участие самого гостя
 * (приложение) или гостя заведения из токена (бэк-офис).
 */
@Injectable()
export class ReferralEarningsService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(
    tenantId: string,
    membershipId: string,
    now = new Date(),
  ): Promise<EarningsSummary> {
    const since = new Date(now.getTime() - RECENT_DAYS * 86_400_000)

    return this.prisma.forTenant(tenantId, async (tx) => {
      const [own, points, cash, friendsTotal, friends] = await Promise.all([
        tx.membership.findFirst({
          where: { id: membershipId, tenantId },
          select: { referralRewardMode: true },
        }),
        tx.ledgerEntry.findMany({
          where: {
            tenantId,
            membershipId,
            type: 'GRANT',
            refType: 'referral',
            reversedBy: { is: null },
          },
          select: { idempotencyKey: true, amount: true, createdAt: true },
        }),
        tx.referralCashEntry.findMany({
          where: { tenantId, membershipId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            type: true,
            amount: true,
            idempotencyKey: true,
            comment: true,
            createdAt: true,
            reversedBy: { select: { id: true } },
          },
        }),
        tx.membership.count({ where: { tenantId, referredById: membershipId } }),
        tx.membership.findMany({
          where: { tenantId, referredById: membershipId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: REFERRAL_FRIENDS_LIST_MAX,
          select: {
            id: true,
            visitsTotal: true,
            createdAt: true,
            guest: { select: { displayName: true } },
          },
        }),
      ])

      const cashEarned: EarnRow[] = cash.filter(
        (row) => row.type === 'EARN' && row.reversedBy === null,
      )
      const earnRows: EarnRow[] = [...points, ...cashEarned]

      return {
        mode: own?.referralRewardMode ?? 'POINTS',
        earned: sumOf(earnRows),
        earnedRecent: sumSince(earnRows, since),
        toPay: cash.reduce((total, row) => total + row.amount, 0),
        paidOut: -cash
          .filter((row) => row.type === 'PAYOUT')
          .reduce((total, row) => total + row.amount, 0),
        friendsTotal,
        friends: friends.map((friend) => ({
          name: shortName(friend.guest.displayName),
          purchases: friend.visitsTotal,
          earned: earnedFrom(earnRows, friend.id),
          joinedAt: friend.createdAt.toISOString(),
        })),
        history: cash.slice(0, REFERRAL_CASH_HISTORY_MAX).map((row) => ({
          id: row.id,
          type: row.type,
          amount: row.amount,
          comment: row.comment,
          createdAt: row.createdAt.toISOString(),
        })),
      }
    })
  }
}
