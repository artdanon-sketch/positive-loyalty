import { Injectable } from '@nestjs/common'
import type {
  GuestHistory,
  GuestHistoryGroup,
  GuestHistoryKind,
  GuestHistoryQuery,
  LedgerRefType,
  LedgerType,
} from '@positive/contracts'

import { PrismaService } from '../core/prisma.service'
import { Prisma } from '../generated/prisma/client'

import { currentGuestId } from './current-guest'
import { kindOf } from './history-kind'

/**
 * История операций гостя. docs/02, раздел 2.11.
 *
 * ГРАНИЦУ ДЕРЖИТ БАЗА: политика `guest_ledger` (миграция 20260826230000) отдаёт
 * гостю только его записи. Условие ниже — чтобы запрос читался.
 *
 * ПОРЯДОК ПО ДАТЕ ОПЕРАЦИИ, А НЕ ПО ДАТЕ ЗАПИСИ. Чек от кассы приходит вебхуком,
 * и вебхук опаздывает: смена, досланная вечером, встала бы поверх сегодняшнего
 * кофе и гость решил бы, что мы перепутали. Сортируем по `occurredAt`, а где
 * его нет — по `createdAt`, как это делает аналитика.
 *
 * НА ОДНУ ЗАПИСЬ БОЛЬШЕ, ЧЕМ ПРОСИЛИ — так узнаём, есть ли что показывать
 * дальше, не считая всю историю целиком.
 */
interface HistoryRow {
  id: string
  tenantId: string
  type: LedgerType
  amount: number
  balanceAfter: number
  basisAmount: number | null
  at: Date
  venue: string
  refType: LedgerRefType | null
  idempotencyKey: string
  reversedType: LedgerType | null
  reversedRefType: LedgerRefType | null
  reversedKey: string | null
  /** Название подарка за баллы. Снятый с витрины политика не покажет — тогда null. */
  itemName: string | null
}

/** Строка истории → смысл записи: отменённая запись пришла тем же запросом. */
const kindOfRow = (row: HistoryRow): GuestHistoryKind =>
  kindOf(
    row,
    row.reversedType === null
      ? null
      : {
          type: row.reversedType,
          refType: row.reversedRefType,
          idempotencyKey: row.reversedKey ?? '',
        },
  )

/**
 * Покупка — запись с суммой чека или оплата баллами; отмена покупки — по отменяемой
 * записи. Сгорание — EXPIRE и его отмена. Награды — всё остальное.
 */
// coalesce: у записи без отменяемой o.* — NULL, и «o.type = …» дал бы NULL, а NOT NULL
// выкинул бы из «Наград» всё подряд (поймано интеграционным тестом).
const IS_PURCHASE = Prisma.sql`coalesce(l."basisAmount" IS NOT NULL OR l.type = 'REDEEM' OR o."basisAmount" IS NOT NULL OR o.type = 'REDEEM', false)`
const IS_EXPIRED = Prisma.sql`coalesce(l.type = 'EXPIRE' OR o.type = 'EXPIRE', false)`
const IS_FRIENDS = Prisma.sql`coalesce(l."refType" = 'referral' OR o."refType" = 'referral', false)`

function groupFilter(group: GuestHistoryGroup | undefined): Prisma.Sql {
  switch (group) {
    case 'PURCHASES':
      return Prisma.sql`AND ${IS_PURCHASE}`
    case 'EXPIRED':
      return Prisma.sql`AND ${IS_EXPIRED}`
    case 'FRIENDS':
      return Prisma.sql`AND ${IS_FRIENDS}`
    case 'REWARDS':
      return Prisma.sql`AND NOT ${IS_PURCHASE} AND NOT ${IS_EXPIRED}`
    default:
      return Prisma.empty
  }
}

@Injectable()
export class GuestHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: GuestHistoryQuery): Promise<GuestHistory> {
    const guestId = currentGuestId()
    const byTenant =
      query.tenantId === undefined ? Prisma.empty : Prisma.sql`AND l."tenantId" = ${query.tenantId}`
    const byGroup = groupFilter(query.group)

    // Сырой запрос — ради порядка: «дата операции, а где её нет — дата записи»
    // через Prisma не выразить. Раньше стояло «occurredAt по убыванию, пустые
    // в конце», и ВСЕ чеки с экрана кассира (у них даты операции нет) уходили под
    // любой старый чек из кассы POSitive: вчерашний кофе оказывался под сентябрём.
    const rows = await this.prisma.forGuest(
      guestId,
      async (tx) =>
        tx.$queryRaw<HistoryRow[]>`
        SELECT
          l.id,
          l."tenantId",
          l.type::text                          AS type,
          l.amount,
          l."balanceAfter",
          l."basisAmount",
          coalesce(l."occurredAt", l."createdAt") AS at,
          t."brandName"                         AS venue,
          l."refType",
          l."idempotencyKey",
          c.name                                AS "itemName",
          o.type::text                          AS "reversedType",
          o."refType"                           AS "reversedRefType",
          o."idempotencyKey"                    AS "reversedKey"
        FROM "LedgerEntry" l
        JOIN "Tenant" t ON t.id = l."tenantId"
        LEFT JOIN "LedgerEntry" o ON o.id = l."reversalOfId"
        LEFT JOIN "CatalogItem" c ON l."refType" = 'catalog_item' AND c.id = l."refId"
        WHERE l."guestId" = ${guestId} ${byTenant} ${byGroup}
        ORDER BY coalesce(l."occurredAt", l."createdAt") DESC, l."createdAt" DESC, l.id DESC
        OFFSET ${query.offset}
        LIMIT ${query.limit + 1}
      `,
    )

    const page = rows.slice(0, query.limit)

    return {
      items: page.map((row) => ({
        id: row.id,
        at: row.at.toISOString(),
        tenantId: row.tenantId,
        venue: row.venue,
        type: row.type,
        points: row.amount,
        basisAmount: row.basisAmount,
        balanceAfter: row.balanceAfter,
        ...(query.detail === undefined ? {} : { kind: kindOfRow(row), note: row.itemName }),
      })),
      hasMore: rows.length > query.limit,
    }
  }
}
