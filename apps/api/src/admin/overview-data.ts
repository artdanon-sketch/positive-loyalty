import type { OverviewEvent } from '@positive/contracts'

import type { Prisma } from '../generated/prisma/client'
import { toNumber } from './dashboard.service'
import { ledgerDetails } from './ledger-detail'
import type { GuestDay } from './overview-math'

/**
 * Данные первого экрана по ОДНОМУ заведению. Все функции ждут клиента внутри
 * `forTenant` этого заведения: сеть собирается из таких чтений, RLS не обходится.
 *
 * Правила чека — как в today.service.ts: отменённый не считается, сутки — по часам
 * заведения, событие — когда произошло, а не когда мы о нём узнали.
 */
export interface VenueData {
  readonly tenantId: string
  readonly brandName: string
  /** Сеть общих баллов; null — баллы у заведения свои. */
  readonly pointsNetworkId: string | null
  readonly today: string
  readonly rows: readonly GuestDay[]
  readonly firstDays: Map<string, string | null>
}

interface ActivityRow {
  guestId: string
  day: string
  firstDay: string | null
  receipts: unknown
  purchases: unknown
  earned: unknown
  spent: unknown
}

export const venueActivity = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
  days: number,
): Promise<VenueData> => {
  const tenant = await tx.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { brandName: true, timezone: true, pointsNetworkId: true },
  })
  const zone = tenant.timezone

  const [clock] = await tx.$queryRaw<Array<{ today: string }>>`
    SELECT to_char(now() AT TIME ZONE ${zone}, 'YYYY-MM-DD') AS today
  `
  // Чей чек, говорит участие, а не журнал: после слияния двух карт прежние записи остаются
  // со старым guestId, и один человек считался бы за двух.
  const rows = await tx.$queryRaw<ActivityRow[]>`
    WITH RECURSIVE cards AS (
      SELECT m.id, m."guestId", m."firstVisitAt"
      FROM "Membership" m
      WHERE m."tenantId" = ${tenantId}::text AND m."mergedIntoId" IS NULL
      UNION ALL
      SELECT m.id, c."guestId", c."firstVisitAt"
      FROM "Membership" m
      JOIN cards c ON c.id = m."mergedIntoId"
      WHERE m."tenantId" = ${tenantId}::text
    ),
    bounds AS (
      SELECT
        date_trunc('day', now() AT TIME ZONE ${zone}) - make_interval(days => ${days}::int - 1) AS from_at,
        date_trunc('day', now() AT TIME ZONE ${zone}) + interval '1 day'                        AS to_at
    ),
    entries AS (
      SELECT
        l."membershipId", l.type, l.amount, l."basisAmount",
        (coalesce(l."occurredAt", l."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE ${zone}) AS local_at
      FROM "LedgerEntry" l
      WHERE l."tenantId" = ${tenantId}::text
        AND (
          (l."refType" = 'receipt' AND l.type IN ('EARN', 'REDEEM'))
          OR (l."refType" = 'catalog_item' AND l.type = 'REDEEM')
        )
        AND NOT EXISTS (
          SELECT 1 FROM "LedgerEntry" r
          WHERE r."tenantId" = ${tenantId}::text AND r."reversalOfId" = l.id
        )
    )
    SELECT
      c."guestId",
      to_char(e.local_at, 'YYYY-MM-DD')                                                       AS "day",
      min(to_char(c."firstVisitAt" AT TIME ZONE 'UTC' AT TIME ZONE ${zone}, 'YYYY-MM-DD'))    AS "firstDay",
      count(*) FILTER (WHERE e.type = 'EARN')                                                 AS "receipts",
      coalesce(sum(e."basisAmount") FILTER (WHERE e.type = 'EARN'), 0)                        AS "purchases",
      coalesce(sum(e.amount) FILTER (WHERE e.type = 'EARN'), 0)                               AS "earned",
      coalesce(-sum(e.amount) FILTER (WHERE e.type = 'REDEEM'), 0)                            AS "spent"
    FROM entries e
    JOIN cards c ON c.id = e."membershipId"
    CROSS JOIN bounds b
    WHERE e.local_at >= b.from_at AND e.local_at < b.to_at
    GROUP BY c."guestId", to_char(e.local_at, 'YYYY-MM-DD')
  `

  return {
    tenantId,
    brandName: tenant.brandName,
    pointsNetworkId: tenant.pointsNetworkId,
    today: clock?.today ?? new Date().toISOString().slice(0, 10),
    rows: rows.map((row) => ({
      guestId: row.guestId,
      day: row.day,
      receipts: toNumber(row.receipts),
      purchases: toNumber(row.purchases),
      earned: toNumber(row.earned),
      spent: toNumber(row.spent),
    })),
    firstDays: new Map(rows.map((row) => [row.guestId, row.firstDay])),
  }
}

/** Первый визит этих гостей в это заведение; кто здесь не бывал — того в ответе нет. */
export const firstDaysOf = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
  guestIds: readonly string[],
): Promise<Map<string, string | null>> => {
  if (guestIds.length === 0) return new Map()

  const rows = await tx.$queryRaw<Array<{ guestId: string; firstDay: string }>>`
    SELECT
      m."guestId",
      to_char(m."firstVisitAt" AT TIME ZONE 'UTC' AT TIME ZONE t.timezone, 'YYYY-MM-DD') AS "firstDay"
    FROM "Membership" m
    JOIN "Tenant" t ON t.id = m."tenantId"
    WHERE m."tenantId" = ${tenantId}::text
      AND m."firstVisitAt" IS NOT NULL
      AND m."guestId" = ANY (${[...guestIds]}::text[])
  `

  return new Map(rows.map((row) => [row.guestId, row.firstDay]))
}

/** Сколько баллов числится за участиями заведения. */
export const venuePoints = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<number> => {
  const { _sum } = await tx.membership.aggregate({
    where: { tenantId },
    _sum: { pointsBalance: true },
  })
  return _sum.pointsBalance ?? 0
}

/**
 * Баллы на руках у гостей ЭТОГО заведения. Баллы общие с соседом — баланс гостя весь:
 * участие одного заведения бывает отрицательным и само по себе ничего не говорит.
 */
export const venuePointsHeld = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<number> => {
  const [row] = await tx.$queryRaw<Array<{ held: unknown }>>`
    SELECT sum(points) AS held
    FROM points_network_totals(
      ARRAY(SELECT "guestId" FROM "Membership" WHERE "tenantId" = ${tenantId}::text)
    )
  `
  return row === undefined || row.held === null ? venuePoints(tx, tenantId) : toNumber(row.held)
}

/** Чьё участие сейчас: влитая карта ведёт к основной. */
const cardOwners = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
  membershipIds: readonly string[],
): Promise<Map<string, string>> => {
  const rows = await tx.$queryRaw<Array<{ from: string; guestId: string }>>`
    WITH RECURSIVE chain AS (
      SELECT m.id AS "from", m."guestId", m."mergedIntoId"
      FROM "Membership" m
      WHERE m."tenantId" = ${tenantId}::text AND m.id = ANY (${[...membershipIds]}::text[])
      UNION ALL
      SELECT c."from", m."guestId", m."mergedIntoId"
      FROM chain c
      JOIN "Membership" m ON m.id = c."mergedIntoId" AND m."tenantId" = ${tenantId}::text
    )
    SELECT "from", "guestId" FROM chain WHERE "mergedIntoId" IS NULL
  `
  return new Map(rows.map((row) => [row.from, row.guestId]))
}

/** Последние события заведения: журнал с именами и вступления в программу. */
export const venueEvents = async (
  tx: Prisma.TransactionClient,
  { tenantId, brandName }: { readonly tenantId: string; readonly brandName: string },
  limit: number,
): Promise<OverviewEvent[]> => {
  const [onTime, backdated, joined] = await Promise.all([
    tx.ledgerEntry.findMany({
      where: { tenantId, occurredAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    }),
    // Записанное задним числом — по дню события: иначе перенос старых баллов при слиянии
    // карт вытеснил бы сегодняшние чеки.
    tx.ledgerEntry.findMany({
      where: { tenantId, occurredAt: { not: null } },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: limit,
    }),
    tx.membership.findMany({
      where: { tenantId, mergedIntoId: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: {
        id: true,
        guestId: true,
        createdAt: true,
        guest: { select: { displayName: true } },
      },
    }),
  ])
  const written = [...onTime, ...backdated]
  const owners = await cardOwners(
    tx,
    tenantId,
    written.map((entry) => entry.membershipId),
  )
  const entries = written.map((entry) => ({
    ...entry,
    guestId: owners.get(entry.membershipId) ?? entry.guestId,
  }))
  const details = await ledgerDetails(tx, tenantId, entries)
  const venue = { tenantId, venue: brandName }

  return [
    ...entries.map((entry) => {
      const detail = details.get(entry.id)
      return {
        ...venue,
        id: entry.id,
        at: (entry.occurredAt ?? entry.createdAt).toISOString(),
        kind: detail?.kind ?? 'OTHER',
        guestId: entry.guestId,
        guestName: detail?.guestName ?? null,
        points: entry.amount,
        amount: entry.type === 'EARN' ? entry.basisAmount : null,
        title: detail?.note ?? null,
      }
    }),
    ...joined.map((member) => ({
      ...venue,
      id: member.id,
      at: member.createdAt.toISOString(),
      kind: 'JOINED',
      guestId: member.guestId,
      guestName: member.guest.displayName,
      points: 0,
      amount: null,
      title: null,
    })),
  ]
    .sort(newestFirst)
    .slice(0, limit)
}

/** ISO-строки одного формата сравниваются как строки. */
export const newestFirst = (a: { readonly at: string }, b: { readonly at: string }): number =>
  a.at === b.at ? 0 : a.at < b.at ? 1 : -1
