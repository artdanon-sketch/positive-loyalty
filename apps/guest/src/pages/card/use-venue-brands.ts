import type { VenueBrand } from '@positive/contracts'

import { useVenueList } from './hooks'

/**
 * Вывески заведений по tenantId — для чипов выбора и «Моих карт», где в кошельке их нет.
 * Берутся из списка «Заведения» (лёгкий запрос, общий кэш со вкладкой). Не пришёл —
 * пустая карта: значки рисуются буквой, ничего не ломается.
 */
export function useVenueBrands(): ReadonlyMap<string, VenueBrand> {
  const list = useVenueList()
  return new Map((list.data?.items ?? []).map((venue) => [venue.tenantId, venue.brand]))
}
