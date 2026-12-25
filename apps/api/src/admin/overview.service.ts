import { Injectable } from '@nestjs/common'
import type { Overview, OverviewPeriod } from '@positive/contracts'

import { TenantContext } from '../common/tenant/tenant-context'
import {
  ownerNetworkRequired,
  ownerNetworkVenues,
  type NetworkVenue,
  type OwnerSession,
} from '../core/owner-network'
import { networkTotals } from '../core/points-network'
import { PrismaService } from '../core/prisma.service'
import {
  firstDaysOf,
  newestFirst,
  venueActivity,
  venueEvents,
  venuePoints,
  venuePointsHeld,
} from './overview-data'
import {
  chartDays,
  daysOf,
  lastDays,
  mergeFirstDays,
  OVERVIEW_DAYS,
  totalsOf,
} from './overview-math'

/** Сколько последних событий показывает экран. */
const EVENTS_LIMIT = 12

/**
 * Первый экран владельца: одно заведение или вся его сеть. docs/02, раздел 5.1.4.
 *
 * СЕТЬ ЧИТАЕТСЯ ПО ЗАВЕДЕНИЯМ. Список — из `owner_network_venues` на каждый запрос,
 * каждое заведение — своей транзакцией `forTenant`, складывает уже код. Запроса «по
 * всем сразу» нет, поэтому и ослаблять RLS не для чего.
 */
@Injectable()
export class OverviewService {
  constructor(private readonly prisma: PrismaService) {}

  async venue(period: OverviewPeriod): Promise<Overview> {
    const { tenantId } = TenantContext.getOrThrow()
    const length = chartDays(period)

    return this.prisma.forTenant(tenantId, async (tx) => {
      const data = await venueActivity(tx, tenantId, length)
      const days = lastDays(data.today, length)
      const totals = totalsOf(data.rows, periodStart(days, period), data.firstDays)

      return {
        period,
        totals,
        pointsHeld: await venuePointsHeld(tx, tenantId),
        totalGuests: await tx.membership.count({ where: { tenantId, mergedIntoId: null } }),
        days: daysOf(data.rows, days, data.firstDays),
        venues: [{ tenantId, brandName: data.brandName, totals }],
        events: await venueEvents(tx, data, EVENTS_LIMIT),
      }
    })
  }

  async network(session: OwnerSession, period: OverviewPeriod): Promise<Overview> {
    const venues = await this.venuesOf(session)
    const length = chartDays(period)

    const parts = await Promise.all(
      venues.map((venue) =>
        this.prisma.forTenant(venue.tenantId, async (tx) => {
          const activity = await venueActivity(tx, venue.tenantId, length)
          const members = await tx.membership.findMany({
            where: { tenantId: venue.tenantId, mergedIntoId: null },
            select: { guestId: true },
          })
          return {
            activity,
            members: members.map((member) => member.guestId),
            points: await venuePoints(tx, venue.tenantId),
            events: await venueEvents(tx, venue, EVENTS_LIMIT),
          }
        }),
      ),
    )

    // «Впервые» — впервые во всю сеть: первый визит ищем и там, где гость сегодня не был.
    const rows = parts.flatMap((part) => part.activity.rows)
    const guestIds = [...new Set(rows.map((row) => row.guestId))]
    const elsewhere = await Promise.all(
      venues.map((venue) =>
        this.prisma.forTenant(venue.tenantId, (tx) => firstDaysOf(tx, venue.tenantId, guestIds)),
      ),
    )
    const firstDays = mergeFirstDays([
      ...parts.map((part) => part.activity.firstDays),
      ...elsewhere,
    ])

    const today = parts.map((part) => part.activity.today).reduce((a, b) => (a > b ? a : b))
    const days = lastDays(today, length)

    return {
      period,
      totals: totalsOf(rows, periodStart(days, period), firstDays),
      pointsHeld: await this.pointsHeld(
        parts.map(({ activity, members, points }) => ({
          tenantId: activity.tenantId,
          networkId: activity.pointsNetworkId,
          members,
          points,
        })),
      ),
      totalGuests: new Set(parts.flatMap((part) => part.members)).size,
      days: daysOf(rows, days, firstDays),
      venues: parts.map(({ activity }) => ({
        tenantId: activity.tenantId,
        brandName: activity.brandName,
        totals: totalsOf(
          activity.rows,
          periodStart(lastDays(activity.today, length), period),
          activity.firstDays,
        ),
      })),
      events: parts
        .flatMap((part) => part.events)
        .sort(newestFirst)
        .slice(0, EVENTS_LIMIT),
    }
  }

  /**
   * Общие баллы — весь баланс гостя, один раз на сеть баллов, а не сумма участий: в сети
   * бывает заведение, которого владелец сейчас не видит, и без него участия уходят в минус.
   */
  private async pointsHeld(
    parts: ReadonlyArray<{
      readonly tenantId: string
      readonly networkId: string | null
      readonly members: readonly string[]
      readonly points: number
    }>,
  ): Promise<number> {
    const own = parts.filter((part) => part.networkId === null)
    const shared = new Map<string, { tenantId: string; guestIds: Set<string> }>()
    for (const { networkId, tenantId, members } of parts) {
      if (networkId === null) continue
      const known = shared.get(networkId) ?? { tenantId, guestIds: new Set<string>() }
      members.forEach((guestId) => known.guestIds.add(guestId))
      shared.set(networkId, known)
    }

    const totals = await Promise.all(
      [...shared.values()].map(({ tenantId, guestIds }) =>
        this.prisma.forTenant(tenantId, (tx) => networkTotals(tx, [...guestIds])),
      ),
    )

    return [
      ...own.map((part) => part.points),
      ...totals.flatMap((map) => [...map.values()]),
    ].reduce((sum, points) => sum + points, 0)
  }

  private async venuesOf(session: OwnerSession): Promise<NetworkVenue[]> {
    const venues = await ownerNetworkVenues(this.prisma, session)
    if (venues.length === 0) {
      throw ownerNetworkRequired()
    }
    return venues
  }
}

const periodStart = (days: readonly string[], period: OverviewPeriod): string =>
  days.at(-OVERVIEW_DAYS[period]) ?? ''
