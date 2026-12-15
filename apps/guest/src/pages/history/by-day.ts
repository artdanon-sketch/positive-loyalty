import type { GuestHistoryEntry } from '@positive/contracts'

/**
 * Записи по дням. День — подпись даты в поясе телефона (`format.date`), а не срез ISO:
 * утренний чек на Пхукете в UTC ещё вчерашний. Порядок сервера сохраняется.
 */
export function byDay(
  items: readonly GuestHistoryEntry[],
  dayOf: (iso: string) => string,
): [string, GuestHistoryEntry[]][] {
  const days = new Map<string, GuestHistoryEntry[]>()
  for (const item of items) {
    const day = dayOf(item.at)
    const list = days.get(day)
    if (list === undefined) {
      days.set(day, [item])
    } else {
      list.push(item)
    }
  }
  return [...days]
}
