import { Injectable, NotFoundException } from '@nestjs/common'
import { ProgramConfig, VenueVertical } from '@positive/contracts'
import type { Tier, TierCondition, VenueFriends, VenuePage, VenueTier } from '@positive/contracts'

import { PrismaService } from '../core/prisma.service'
import { ReferralEarningsService } from '../core/referral-earnings.service'
import { checkRates, resolveTier, tierProgress, tierShare } from '../core/tiers'
import { BRAND_SELECT, toVenueBrand } from '../core/venue-brand'
import { welcomeOffer } from '../core/welcome-offer'

import { currentGuestId } from './current-guest'

/** Рейтинг меняется медленно, а страницу открывают при каждом визите. */
const RATING_MS = 10 * 60_000

type Rating = VenuePage['rating']

/** Вид, которого приложение не знает, — «другое». */
const VERTICAL_OR_OTHER = VenueVertical.catch('OTHER')

const NOT_MEMBER = {
  error: { code: 'NOT_FOUND', message: 'Вы ещё не гость этого заведения' },
}

/**
 * Страница заведения и «Друзья» в приложении гостя. docs/02, разделы 2.5 и 2.16.
 *
 * СТАТУС И СТАВКИ — ТЕМ ЖЕ РАСЧЁТОМ, ЧТО У КАССЫ (core/tiers.ts): цифра на экране, которую
 * касса не подтвердит, хуже, чем её отсутствие. По той же причине неразборчивые настройки —
 * отказ, а не умолчания.
 *
 * Участие гость читает своим контуром; рейтинг и круги друзей — контуром заведения: чужие
 * отзывы и чужих гостей гостевой контур не отдаёт, наружу уходят только числа.
 */
@Injectable()
export class GuestVenuePageService {
  private readonly ratings = new Map<string, { until: number; value: Promise<Rating> }>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly earnings: ReferralEarningsService,
  ) {}

  async page(tenantId: string): Promise<VenuePage> {
    const { member, config } = await this.membership(tenantId)
    const facts = {
      tierId: member.tierId,
      tierManual: member.tierManual,
      spentTotal: member.spentTotal,
      visitsTotal: member.visitsTotal,
      // Как в кошельке: условие по рекомендациям гость увидит словами, без счёта.
      referrals: 0,
    }
    const current = resolveTier(config.tiers, facts)
    const ahead = tierProgress(config.tiers, current, facts)
    const rates = checkRates(config, current)
    const [brand, rating] = await Promise.all([
      this.prisma.tenantBrand.findUnique({ where: { tenantId }, select: BRAND_SELECT }),
      this.rating(tenantId),
    ])
    const address = config.profile?.address.trim() ?? ''

    return {
      tenantId,
      brand: toVenueBrand(brand),
      vertical: VERTICAL_OR_OTHER.parse(member.tenant.vertical),
      address: address === '' ? null : address,
      mode: config.mode,
      // Контрольной группе касса не даёт ни баллов, ни скидки — и обещать нечего.
      earnRate: member.isControlGroup ? 0 : rates.earnRate,
      redeemRate: rates.redeemRate,
      rating,
      friendReward: member.referralRewardMode,
      welcome: welcomeOffer(config.welcomeBonus),
      progress: ahead === null ? null : tierShare(ahead.next, facts),
      tiers: member.isControlGroup ? [] : ladder(config.tiers, current, ahead?.next ?? null),
    }
  }

  async friends(tenantId: string): Promise<VenueFriends> {
    const { member, config } = await this.membership(tenantId)
    const { referral } = config
    const levels = referral.enabled ? referral.levels : []
    // Процент третьего круга без второго — тоже настройка: считаем до последнего ненулевого.
    const depth = levels.reduce((deepest, pct, index) => (pct > 0 ? index + 1 : deepest), 0)
    const found = await this.earnings.circles(tenantId, member.id, depth)

    return {
      tenantId,
      mode: found.mode,
      reward: referral.enabled ? referral.reward : 0,
      welcome: welcomeOffer(config.welcomeBonus),
      circles: found.circles.flatMap((circle, index) => {
        const pct = levels[index] ?? 0

        return pct > 0 ? [{ level: index + 1, pct, ...circle }] : []
      }),
      invited: found.invited,
      came: found.came,
      rewardLimit: referral.limit,
      rewards: found.rewards,
      earned: found.earned,
    }
  }

  private async membership(tenantId: string) {
    const guestId = currentGuestId()
    const member = await this.prisma.forGuest(guestId, async (tx) =>
      tx.membership.findFirst({
        where: { guestId, tenantId },
        select: {
          id: true,
          tierId: true,
          tierManual: true,
          spentTotal: true,
          visitsTotal: true,
          referralRewardMode: true,
          isControlGroup: true,
          tenant: { select: { settings: true, vertical: true } },
        },
      }),
    )
    const config = ProgramConfig.safeParse(member?.tenant.settings ?? {})

    if (member === null || !config.success) {
      throw new NotFoundException(NOT_MEMBER)
    }

    return { member, config: config.data }
  }

  private rating(tenantId: string, now = Date.now()): Promise<Rating> {
    const hit = this.ratings.get(tenantId)
    if (hit !== undefined && now < hit.until) {
      return hit.value
    }

    const value = this.loadRating(tenantId)
    this.ratings.set(tenantId, { until: now + RATING_MS, value })
    // Неудачу не запоминаем: следующий спросит заново.
    value.catch(() => {
      this.ratings.delete(tenantId)
    })

    return value
  }

  private async loadRating(tenantId: string): Promise<Rating> {
    const { _avg, _count } = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.review.aggregate({ where: { tenantId }, _avg: { rating: true }, _count: true }),
    )

    return _avg.rating === null || _count === 0
      ? null
      : { average: Math.round(_avg.rating * 10) / 10, count: _count }
  }
}

const threshold = (tier: Tier, type: TierCondition['type']): number | null =>
  tier.conditions.find((condition) => condition.type === type)?.gt ?? null

/** Скрытый статус в лестницу не входит, даже если он у гостя: это личное решение владельца. */
function ladder(tiers: readonly Tier[], current: Tier | null, next: Tier | null): VenueTier[] {
  const at = current === null ? -1 : tiers.indexOf(current)

  return tiers.flatMap((tier, index) =>
    tier.hidden
      ? []
      : [
          {
            name: tier.name,
            earnRate: tier.earnRate,
            redeemRate: tier.redeemRate,
            spentOver: threshold(tier, 'SPENT_TOTAL'),
            visitsOver: threshold(tier, 'VISITS_TOTAL'),
            friendsOver: threshold(tier, 'REFERRALS'),
            state:
              tier === current
                ? ('CURRENT' as const)
                : tier === next
                  ? ('NEXT' as const)
                  : index < at
                    ? ('DONE' as const)
                    : ('AHEAD' as const),
          },
        ],
  )
}
