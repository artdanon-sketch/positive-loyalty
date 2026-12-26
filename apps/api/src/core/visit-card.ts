import type { VisitCountBy, VisitItem } from '@positive/contracts'

/** Правила карточки посещений. docs/02, раздел 3.12. Чистые функции. */

export interface CountedMark {
  readonly item: VisitItem
  readonly createdAt: Date
}

interface Pile {
  item: VisitItem
  count: number
  last: number
}

/** Чаще — выше; поровну — выше та, что была позже (бриф владельца 27.12.2026). */
const byLead = (a: Pile, b: Pile): number => b.count - a.count || b.last - a.last

/**
 * Сложить одинаковое. Порядок отметок — от старых к новым: «позже» решает место в списке, а
 * не время, иначе две отметки одной миллисекунды давали бы разный подарок от раза к разу.
 */
const pile = (marks: readonly CountedMark[], keyOf: (item: VisitItem) => string): Pile[] => {
  const piles = new Map<string, Pile>()
  marks.forEach(({ item }, index) => {
    const key = keyOf(item)
    // Слова и цена — с последней отметки: услугу могли переименовать.
    piles.set(key, { item, count: (piles.get(key)?.count ?? 0) + 1, last: index })
  })
  return [...piles.values()].sort(byLead)
}

const optionKey = (item: VisitItem): string => `${item.serviceId}:${item.optionKey}`

export const tallyOf = (
  marks: readonly CountedMark[],
): Array<{ readonly item: VisitItem; readonly count: number }> =>
  pile(marks, optionKey).map(({ item, count }) => ({ item, count }))

/**
 * Что дарим: чего было больше. Считаем только вид — длительность берём ту, что у этого вида
 * была чаще: подарок обязан назвать мастеру и её.
 */
export const leaderOf = (
  marks: readonly CountedMark[],
  countBy: VisitCountBy,
): VisitItem | null => {
  if (countBy === 'OPTION') {
    return pile(marks, optionKey)[0]?.item ?? null
  }
  const top = pile(marks, (item) => item.serviceId)[0]
  return top === undefined
    ? null
    : (pile(
        marks.filter(({ item }) => item.serviceId === top.item.serviceId),
        optionKey,
      )[0]?.item ?? null)
}
