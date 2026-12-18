import { Injectable } from '@nestjs/common'
import type { VenuePage } from '@positive/contracts'

import { PrismaService } from './prisma.service'

/** Рейтинг меняется медленно, а страницу и список открывают при каждом визите. */
const RATING_MS = 10 * 60_000

export type Rating = VenuePage['rating']

/** Средняя оценка заведения из отзывов гостей. Контуром заведения: наружу — только числа. */
@Injectable()
export class VenueRatingService {
  private readonly ratings = new Map<string, { until: number; value: Promise<Rating> }>()

  constructor(private readonly prisma: PrismaService) {}

  of(tenantId: string, now = Date.now()): Promise<Rating> {
    const hit = this.ratings.get(tenantId)
    if (hit !== undefined && now < hit.until) {
      return hit.value
    }

    const value = this.load(tenantId)
    this.ratings.set(tenantId, { until: now + RATING_MS, value })
    // Неудачу не запоминаем: следующий спросит заново.
    value.catch(() => {
      this.ratings.delete(tenantId)
    })

    return value
  }

  /** null — отзывов нет: строки рейтинга нет, а не «0,0». */
  private async load(tenantId: string): Promise<Rating> {
    const { _avg, _count } = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.review.aggregate({ where: { tenantId }, _avg: { rating: true }, _count: true }),
    )

    return _avg.rating === null || _count === 0
      ? null
      : { average: Math.round(_avg.rating * 10) / 10, count: _count }
  }
}
