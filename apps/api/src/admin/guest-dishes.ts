import { localName, ReceiptDish, RECEIPT_REF_TYPES } from '@positive/contracts'
import type { AdminGuestOrder, GuestDish, GuestFavorite } from '@positive/contracts'

import type { Prisma } from '../generated/prisma/client'

/** По стольким последним чекам считаем любимое: вкус пятилетней давности — уже не вкус. */
const RECEIPTS_LIMIT = 500

/** Взял однажды — ещё не любит. */
const FAVORITE_FROM = 2

const FAVORITES_LIMIT = 10

interface ReceiptFood {
  readonly dishes: GuestDish[]
  /** Чек пробит по этому заказу с сайта. */
  readonly orderNumber: number | null
}

export interface GuestFood {
  /** Чек кассы → что в нём. Чека нет — касса состава не прислала. */
  readonly receipts: ReadonlyMap<string, ReceiptFood>
  /** Заказы с сайта, которых на кассе ещё не пробили: пробитые уже стоят чеком. */
  readonly openOrders: AdminGuestOrder[]
  readonly favorites: GuestFavorite[]
}

/** Состав — JSON, записанный прошлыми версиями: незнакомая строка пропускается, а не роняет карточку. */
const dishesOf = (items: Prisma.JsonValue, locale: string): GuestDish[] =>
  (Array.isArray(items) ? items : []).flatMap((item) => {
    const parsed = ReceiptDish.safeParse(item)
    if (!parsed.success) return []
    const { name, qty, options, shared, from } = parsed.data
    return [
      {
        name: localName(name, locale),
        qty,
        options: options.map((option) => localName(option, locale)),
        shared: shared ?? false,
        from: from ?? null,
      },
    ]
  })

/**
 * Что гость ел в одном заведении. docs/02, раздел 5.2.6. Внутри `forTenant`.
 *
 * Заказ с сайта прячется, только если его чек виден в этой же карточке: у склеенной карты
 * старые чеки остаются на прежнем участии, и без этой проверки еда пропала бы вовсе.
 */
export const guestFood = async (
  tx: Prisma.TransactionClient,
  {
    tenantId,
    guestId,
    membershipId,
    orders,
    locale,
  }: {
    tenantId: string
    guestId: string
    membershipId: string
    orders: readonly AdminGuestOrder[]
    locale: string
  },
): Promise<GuestFood> => {
  const rows = await tx.receiptDishes.findMany({
    where: { tenantId, guestId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: RECEIPTS_LIMIT,
    select: { receiptId: true, siteOrderNo: true, items: true },
  })
  const earns = await tx.ledgerEntry.findMany({
    where: {
      tenantId,
      type: 'EARN',
      refType: { in: [...RECEIPT_REF_TYPES] },
      refId: { in: rows.map((row) => row.receiptId) },
    },
    select: { refId: true, membershipId: true, reversedBy: { select: { id: true } } },
  })
  const cancelled = new Set(earns.flatMap((e) => (e.reversedBy === null ? [] : [e.refId])))
  const onThisCard = new Set(
    earns.flatMap((e) => (e.membershipId === membershipId ? [e.refId] : [])),
  )

  const receipts = new Map(
    rows.map((row) => [
      row.receiptId,
      { dishes: dishesOf(row.items, locale), orderNumber: row.siteOrderNo },
    ]),
  )
  const rung = (visible: (receiptId: string) => boolean): Set<number | null> =>
    new Set(rows.flatMap((row) => (visible(row.receiptId) ? [row.siteOrderNo] : [])))
  const rungHere = rung((receiptId) => onThisCard.has(receiptId))
  const rungAnywhere = rung(() => true)

  return {
    receipts,
    openOrders: orders.filter((order) => !rungHere.has(order.number)),
    favorites: favoritesOf(tenantId, [
      // Общее блюдо раздельного счёта заказали на всех: о вкусе одного гостя оно не говорит.
      ...[...receipts].flatMap(([receiptId, { dishes }]) =>
        cancelled.has(receiptId)
          ? []
          : [dishes.filter((dish) => !dish.shared).map((dish) => dish.name)],
      ),
      ...orders
        .filter((order) => !rungAnywhere.has(order.number))
        .map((order) => order.items.map((item) => localName(item.name, locale))),
    ]),
  }
}

/** Считаем чеки, а не порции: четыре пива за вечер — один раз, а не четыре. */
const favoritesOf = (tenantId: string, meals: readonly string[][]): GuestFavorite[] => {
  const known = new Map<string, { name: string; times: number }>()
  for (const meal of meals) {
    for (const [key, name] of new Map(meal.map((dish) => [dish.toLowerCase(), dish]))) {
      const seen = known.get(key)
      if (seen === undefined) known.set(key, { name, times: 1 })
      else seen.times += 1
    }
  }

  return [...known.values()]
    .filter(({ times }) => times >= FAVORITE_FROM)
    .sort((a, b) => b.times - a.times || a.name.localeCompare(b.name))
    .slice(0, FAVORITES_LIMIT)
    .map((favorite) => ({ tenantId, ...favorite }))
}
