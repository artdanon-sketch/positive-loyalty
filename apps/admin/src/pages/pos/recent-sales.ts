import { VOID_WINDOW_MS } from './hooks'

/**
 * Последние чеки этого кассира на этом планшете — чтобы отменить, не уходя с экрана.
 *
 * НЕ «ИСТОРИЯ». Ту владелец закрывает кассиру по умолчанию, и обходить его решение
 * нельзя. Здесь только то, что человек провёл сам в этой вкладке: он это уже видел.
 * Поэтому и лежит в sessionStorage — закрыли вкладку, список кончился, — и чужому
 * сменщику на том же планшете не показывается.
 */
export interface RecentSale {
  readonly transactionId: string
  readonly guest: string | null
  readonly earned: number
  readonly redeemed: number
  readonly at: number
  readonly voided?: true
}

const KEY = 'positive.pos.recent'
const KEEP = 5

interface Stored {
  readonly staffId: string
  readonly items: readonly RecentSale[]
}

export const readRecent = (staffId: string): readonly RecentSale[] => {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null') as Stored | null
    return stored !== null && stored.staffId === staffId ? stored.items : []
  } catch {
    return []
  }
}

export const writeRecent = (staffId: string, items: readonly RecentSale[]): void => {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ staffId, items } satisfies Stored))
  } catch {
    // Приватный режим: список проживёт до перезагрузки страницы.
  }
}

export const withSale = (items: readonly RecentSale[], sale: RecentSale): readonly RecentSale[] =>
  [sale, ...items.filter((item) => item.transactionId !== sale.transactionId)].slice(0, KEEP)

export const withVoided = (
  items: readonly RecentSale[],
  transactionId: string,
): readonly RecentSale[] =>
  items.map((item) => (item.transactionId === transactionId ? { ...item, voided: true } : item))

/** Сколько минут ещё можно отменить самому. 0 — уже только менеджер. */
export const minutesToVoid = (sale: RecentSale, now: number): number =>
  Math.max(0, Math.ceil((VOID_WINDOW_MS - (now - sale.at)) / 60_000))
