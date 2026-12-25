import type { OverviewDay, OverviewPeriod, OverviewTotals } from '@positive/contracts'

/**
 * Счёт первого экрана владельца. docs/02, раздел 5.1.4. Чистые функции: правила
 * («гость один раз», «впервые во всю сеть») проверяются без базы.
 */

export const OVERVIEW_DAYS: Readonly<Record<OverviewPeriod, number>> = {
  today: 1,
  '7d': 7,
  '30d': 30,
}

/** График короче недели ничего не показывает: у «Сегодня» он тоже семь дней. */
const CHART_MIN_DAYS = 7

export const chartDays = (period: OverviewPeriod): number =>
  Math.max(CHART_MIN_DAYS, OVERVIEW_DAYS[period])

/** Гость за один день в одном заведении. Отменённые чеки сюда не попадают. */
export interface GuestDay {
  readonly guestId: string
  /** День по часам заведения, `YYYY-MM-DD`. */
  readonly day: string
  /** 0 — чека не было, только списание. */
  readonly receipts: number
  readonly purchases: number
  readonly earned: number
  readonly spent: number
}

/** Первый визит гостя: день или null, когда его не было или он неизвестен. */
export type FirstDays = ReadonlyMap<string, string | null>

export const EMPTY_TOTALS: OverviewTotals = {
  guests: 0,
  newGuests: 0,
  returned: 0,
  purchases: 0,
  receipts: 0,
  pointsEarned: 0,
  pointsSpent: 0,
}

/** Дни подряд, последний — `today`. Полдень UTC: сдвиг на сутки не зависит от поясов. */
export const lastDays = (today: string, count: number): string[] => {
  const end = Date.parse(`${today}T12:00:00Z`)

  return Array.from({ length: count }, (_, index) =>
    new Date(end - (count - 1 - index) * 86_400_000).toISOString().slice(0, 10),
  )
}

/**
 * Первый визит во всю сеть — самый ранний из заведений. Гость Kefir, впервые зашедший
 * в ThaiNuki, для сети не новый. Неизвестная дата (null) при живом чеке значит «бывал».
 */
export const mergeFirstDays = (all: readonly FirstDays[]): Map<string, string | null> => {
  const result = new Map<string, string | null>()
  for (const days of all) {
    for (const [guestId, day] of days) {
      const known = result.get(guestId)
      result.set(
        guestId,
        known === undefined
          ? day
          : known === null || day === null
            ? null
            : day < known
              ? day
              : known,
      )
    }
  }
  return result
}

/** Итоги за дни с `from` по сегодня. Гость из двух заведений и двух дней — один. */
export const totalsOf = (
  rows: readonly GuestDay[],
  from: string,
  firstDays: FirstDays,
): OverviewTotals => {
  const buyers = new Set<string>()
  const totals = { ...EMPTY_TOTALS }

  for (const row of rows) {
    if (row.day < from) continue
    if (row.receipts > 0) buyers.add(row.guestId)
    totals.receipts += row.receipts
    totals.purchases += row.purchases
    totals.pointsEarned += row.earned
    totals.pointsSpent += row.spent
  }

  const newGuests = [...buyers].filter((guestId) => (firstDays.get(guestId) ?? '') >= from).length

  return { ...totals, guests: buyers.size, newGuests, returned: buyers.size - newGuests }
}

/** Ряд графика: дни без гостей — нулями, провал должен быть виден. */
export const daysOf = (
  rows: readonly GuestDay[],
  days: readonly string[],
  firstDays: FirstDays,
): OverviewDay[] => {
  const byDay = new Map(days.map((day) => [day, new Set<string>()]))
  for (const row of rows) {
    if (row.receipts > 0) byDay.get(row.day)?.add(row.guestId)
  }

  return [...byDay].map(([date, guests]) => {
    const fresh = [...guests].filter((guestId) => firstDays.get(guestId) === date).length
    return { date, new: fresh, returning: guests.size - fresh }
  })
}
