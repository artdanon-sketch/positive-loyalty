import { Injectable, NotFoundException } from '@nestjs/common'
import { offerTitle } from '@positive/contracts'
import type {
  GuestFavorite,
  NetworkGuestCard,
  NetworkGuestRow,
  NetworkGuestsList,
  NetworkGuestsQuery,
  NetworkTimelineItem,
  NetworkWallet,
} from '@positive/contracts'

import type { Prisma } from '../generated/prisma/client'
import {
  ownerNetworkRequired,
  ownerNetworkVenues,
  type NetworkVenue,
  type OwnerSession,
} from '../core/owner-network'
import { networkTotals } from '../core/points-network'
import { PrismaService } from '../core/prisma.service'
import { GuestAudienceService } from './guest-audience.service'
import { guestFood } from './guest-dishes'
import { ledgerDetails } from './ledger-detail'
import { newestFirst } from './overview-data'
import { guestSiteOrders } from './site-orders'

/** Сколько последних записей каждого вида берём из одного заведения. */
const TIMELINE_LIMIT = 50

/** Гость в одном заведении — как его прочитали внутри `forTenant`. */
interface Member {
  readonly venue: NetworkVenue
  readonly membershipId: string
  readonly guestId: string
  readonly displayName: string | null
  readonly phone: string | null
  /** Кошелёк: сеть общих баллов или само заведение. */
  readonly wallet: string
  readonly points: number
  readonly visitsTotal: number
  readonly spentTotal: number
  readonly firstVisitAt: Date | null
  readonly lastVisitAt: Date | null
}

/**
 * Гости всех заведений владельца: каждый один раз. docs/02, раздел 5.2.6.
 *
 * ТОЛЬКО ЧТЕНИЕ. Подарить, поправить баллы, написать — через обычный переход в
 * выбранное заведение (`/auth/staff/venues/switch`): у записи всегда один хозяин.
 *
 * Право — список `owner_network_venues` на каждый запрос; каждое заведение читается
 * своей транзакцией `forTenant` (см. overview.service.ts).
 */
@Injectable()
export class NetworkGuestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audience: GuestAudienceService,
  ) {}

  async list(session: OwnerSession, query: NetworkGuestsQuery): Promise<NetworkGuestsList> {
    const venues = await this.venuesOf(session)
    if (query.venue !== undefined && !venues.some((item) => item.tenantId === query.venue)) {
      // Чужое неотличимо от несуществующего.
      throw notFound('Заведение не найдено')
    }

    const found = await Promise.all(
      venues.map(async (venue) => ({
        venue,
        rows: await this.prisma.forTenant(venue.tenantId, async (tx) =>
          tx.membership.findMany({
            // Влитая карта — пустая оболочка того же человека, а не ещё один гость.
            where: {
              AND: [
                await this.audience.where(tx, venue.tenantId, { q: query.q }),
                { mergedIntoId: null },
              ],
            },
            select: { guestId: true, lastVisitAt: true },
          }),
        ),
      })),
    )

    const everyone = lastSeen(found.flatMap((part) => part.rows))
    const shown =
      query.venue === undefined
        ? everyone
        : lastSeen(found.filter((p) => p.venue.tenantId === query.venue).flatMap((p) => p.rows))
    const page = [...shown.entries()]
      .sort(([idA, a], [idB, b]) => b - a || (idA < idB ? -1 : 1))
      .slice(query.offset, query.offset + query.limit)
      .map(([guestId]) => guestId)

    const members = await this.members(venues, page)

    return {
      items: page.flatMap((guestId) => rowOf(members.filter((item) => item.guestId === guestId))),
      total: shown.size,
      all: everyone.size,
      venues: found.map(({ venue, rows }) => ({
        tenantId: venue.tenantId,
        brandName: venue.brandName,
        guests: rows.length,
      })),
    }
  }

  async card(session: OwnerSession, guestId: string, locale: string): Promise<NetworkGuestCard> {
    const venues = await this.venuesOf(session)
    const members = await this.members(venues, [guestId])
    const [row] = rowOf(members)

    if (row === undefined) {
      throw notFound('Гость не найден')
    }

    const lanes = await Promise.all(
      members.map((member) =>
        this.prisma.forTenant(member.venue.tenantId, (tx) => timelineOf(tx, member, locale)),
      ),
    )
    const visitsTotal = members.reduce((sum, member) => sum + member.visitsTotal, 0)
    const spentTotal = members.reduce((sum, member) => sum + member.spentTotal, 0)

    return {
      guestId,
      displayName: row.displayName,
      phone: row.phone,
      since: edge(
        members.map((member) => member.firstVisitAt),
        Math.min,
      ),
      visitsTotal,
      spentTotal,
      averageCheck: visitsTotal === 0 ? null : Math.floor(spentTotal / visitsTotal),
      wallets: walletsOf(members),
      venues: row.venues,
      timeline: lanes.flatMap((lane) => lane.items).sort(newestFirst),
      timelineTruncated: lanes.some((lane) => lane.truncated),
      favorites: lanes.flatMap((lane) => lane.favorites).sort((a, b) => b.times - a.times),
    }
  }

  private async members(venues: readonly NetworkVenue[], guestIds: string[]): Promise<Member[]> {
    const parts = await Promise.all(
      venues.map((venue) =>
        this.prisma.forTenant(venue.tenantId, async (tx) => {
          const { tenantId } = venue
          const rows = await tx.membership.findMany({
            where: { tenantId, guestId: { in: guestIds }, mergedIntoId: null },
            include: {
              guest: { select: { displayName: true, phoneE164: true } },
              tenant: { select: { pointsNetworkId: true } },
            },
          })
          const shared = await networkTotals(
            tx,
            rows.map((row) => row.guestId),
          )

          return rows.map((row): Member => ({
            venue,
            membershipId: row.id,
            guestId: row.guestId,
            displayName: row.guest.displayName,
            phone: row.guest.phoneE164,
            wallet: row.tenant.pointsNetworkId ?? tenantId,
            points: shared.get(row.guestId) ?? row.pointsBalance,
            visitsTotal: row.visitsTotal,
            spentTotal: row.spentTotal,
            firstVisitAt: row.firstVisitAt,
            lastVisitAt: row.lastVisitAt,
          }))
        }),
      ),
    )

    return parts.flat()
  }

  private async venuesOf(session: OwnerSession): Promise<NetworkVenue[]> {
    const venues = await ownerNetworkVenues(this.prisma, session)
    if (venues.length === 0) {
      throw ownerNetworkRequired()
    }
    return venues
  }
}

const notFound = (message: string): NotFoundException =>
  new NotFoundException({ error: { code: 'NOT_FOUND', message } })

/** Гость → последний визит где угодно; 0 — ещё не был. */
const lastSeen = (
  rows: ReadonlyArray<{ readonly guestId: string; readonly lastVisitAt: Date | null }>,
): Map<string, number> => {
  const result = new Map<string, number>()
  for (const { guestId, lastVisitAt } of rows) {
    result.set(guestId, Math.max(result.get(guestId) ?? 0, lastVisitAt?.getTime() ?? 0))
  }
  return result
}

const edge = (
  dates: ReadonlyArray<Date | null>,
  pick: (...times: number[]) => number,
): string | null => {
  const times = dates.flatMap((date) => (date === null ? [] : [date.getTime()]))
  return times.length === 0 ? null : new Date(pick(...times)).toISOString()
}

/** Общие баллы двух заведений — один кошелёк, а не два одинаковых. */
const walletsOf = (members: readonly Member[]): NetworkWallet[] => {
  const byWallet = new Map<string, { points: number; venues: string[] }>()
  for (const { wallet, points, venue } of members) {
    const known = byWallet.get(wallet)
    if (known === undefined) byWallet.set(wallet, { points, venues: [venue.brandName] })
    else known.venues.push(venue.brandName)
  }
  return [...byWallet.values()]
}

/** Участия одного гостя → строка списка; участий нет — строки нет. */
const rowOf = (members: readonly Member[]): NetworkGuestRow[] => {
  const [first] = members
  if (first === undefined) return []

  return [
    {
      guestId: first.guestId,
      displayName: first.displayName,
      phone: first.phone,
      points: walletsOf(members).reduce((sum, wallet) => sum + wallet.points, 0),
      lastVisitAt: edge(
        members.map((member) => member.lastVisitAt),
        Math.max,
      ),
      venues: members.map((member) => ({
        tenantId: member.venue.tenantId,
        brandName: member.venue.brandName,
        visitsTotal: member.visitsTotal,
        spentTotal: member.spentTotal,
        lastVisitAt: member.lastVisitAt?.toISOString() ?? null,
      })),
    },
  ]
}

/** Лента гостя в одном заведении: журнал с блюдами чеков, выданные подарки, заказы с сайта. */
const timelineOf = async (
  tx: Prisma.TransactionClient,
  { venue: { tenantId }, guestId, membershipId }: Member,
  locale: string,
): Promise<{ items: NetworkTimelineItem[]; truncated: boolean; favorites: GuestFavorite[] }> => {
  const take = TIMELINE_LIMIT + 1
  const [entries, grants, orders] = await Promise.all([
    tx.ledgerEntry.findMany({
      where: { tenantId, membershipId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      include: { reversedBy: { select: { id: true } } },
    }),
    tx.offerGrant.findMany({
      where: { tenantId, guestId },
      orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
      take,
      select: { id: true, issuedAt: true, state: true, offer: { select: { i18n: true } } },
    }),
    guestSiteOrders(tx, tenantId, guestId, take),
  ])
  const details = await ledgerDetails(tx, tenantId, entries)
  const food = await guestFood(tx, { tenantId, guestId, membershipId, orders, locale })
  const blank = { tenantId, points: 0, amount: null, title: null, reversed: false } as const
  const plain = { orderNumber: null, items: [] }

  return {
    items: [
      ...entries.slice(0, TIMELINE_LIMIT).map((entry) => ({
        ...blank,
        ...plain,
        // Блюда — у покупки, а не у оплаты баллами по тому же чеку.
        ...(entry.type === 'EARN' ? food.receipts.get(entry.refId ?? '') : null),
        id: entry.id,
        at: (entry.occurredAt ?? entry.createdAt).toISOString(),
        kind: details.get(entry.id)?.kind ?? 'OTHER',
        points: entry.amount,
        amount: entry.type === 'EARN' ? entry.basisAmount : null,
        title: details.get(entry.id)?.note ?? null,
        reversed: entry.reversedBy !== null,
      })),
      ...grants.slice(0, TIMELINE_LIMIT).map((grant) => ({
        ...blank,
        ...plain,
        id: grant.id,
        at: grant.issuedAt.toISOString(),
        kind: 'COUPON',
        title: offerTitle(grant.offer.i18n, locale),
        reversed: grant.state === 'VOID',
      })),
      ...food.openOrders.slice(0, TIMELINE_LIMIT).map((order) => ({
        ...blank,
        id: order.id,
        at: order.at,
        kind: 'ORDER',
        amount: order.total,
        orderNumber: order.number,
        items: order.items,
      })),
    ],
    truncated: [entries, grants, orders].some((list) => list.length > TIMELINE_LIMIT),
    favorites: food.favorites,
  }
}
