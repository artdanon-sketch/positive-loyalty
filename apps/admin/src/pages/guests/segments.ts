import type { TranslationKey } from '../../shared/i18n'
import { FILTER_KEYS } from './filters'
import type { GuestFilters } from './filters'

/**
 * Быстрые срезы над списком: пять вопросов, с которыми сюда приходят чаще всего.
 *
 * Каждый — обычный набор фильтров, а не отдельная выборка: его видно в «Фильтрах»,
 * он живёт в адресе и пересылается ссылкой.
 */
export interface GuestSegment {
  readonly id: string
  readonly label: TranslationKey
  readonly filters: GuestFilters
}

export const GUEST_SEGMENTS: readonly GuestSegment[] = [
  { id: 'all', label: 'guests.segment.all', filters: {} },
  { id: 'regular', label: 'guests.segment.regular', filters: { visitsFrom: 5 } },
  { id: 'sleeping', label: 'guests.segment.sleeping', filters: { sleeping: 30 } },
  { id: 'birthday', label: 'guests.segment.birthday', filters: { birthday: 'week' } },
  { id: 'first', label: 'guests.segment.first', filters: { visitsFrom: 1, visitsTo: 1 } },
]

/** Какой срез сейчас открыт. Порядок списка не считается: он никого не отсеивает. */
export const activeSegment = (filters: GuestFilters): string | null =>
  GUEST_SEGMENTS.find((segment) =>
    FILTER_KEYS.every((key) => filters[key] === segment.filters[key]),
  )?.id ?? null

/** Сколько фильтров включено — число на кнопке «Фильтры». */
export const countFilters = (filters: GuestFilters): number =>
  FILTER_KEYS.filter((key) => filters[key] !== undefined).length
