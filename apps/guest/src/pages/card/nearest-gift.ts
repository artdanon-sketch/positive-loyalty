import type { GuestCatalogItem } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n/dictionaries'

/** Награды одного заведения: баллы тратятся только там, где начислены. */
export function venueGifts(
  items: readonly GuestCatalogItem[],
  tenantId: string,
): GuestCatalogItem[] {
  return items.filter((item) => item.tenantId === tenantId)
}

/** Подарок, на который хватает, иначе — самый дешёвый из недоступных. */
export function nearestGift(items: readonly GuestCatalogItem[]): GuestCatalogItem | null {
  const sorted = [...items].sort((a, b) => a.pointsPrice - b.pointsPrice)
  return sorted.filter((item) => item.affordable).at(-1) ?? sorted[0] ?? null
}

/**
 * Подпись цены подарка: хватает — «120 баллов», не хватает — «ещё 95 баллов».
 * Одна на ближайший подарок и ленту «За баллы», чтобы они не разошлись.
 */
export function giftPriceText(
  item: GuestCatalogItem,
  balance: number,
  t: (key: TranslationKey) => string,
  points: (minor: number) => string,
): string {
  return item.affordable
    ? points(item.pointsPrice)
    : t('gift.left').replace('{points}', points(Math.max(0, item.pointsPrice - balance)))
}
