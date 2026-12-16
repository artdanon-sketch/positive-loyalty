import type { ListedVenue, VenueCategory, VenueVertical } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n/dictionaries'

/** Категория из бэк-офиса; не заполнена — вид заведения из профиля. */
export type VenueKind = VenueCategory | VenueVertical

export const kindOf = (venue: Pick<ListedVenue, 'category' | 'vertical'>): VenueKind =>
  venue.category ?? venue.vertical

/** Порядок — он же порядок фильтра. */
export const KINDS: readonly VenueKind[] = [
  'RUSSIAN',
  'THAI',
  'SUSHI',
  'EUROPEAN',
  'RESTAURANT',
  'COFFEE',
  'BAR',
  'MASSAGE',
  'BEAUTY',
  'SPA',
  'FLOWERS',
  'RETAIL',
  'RENTAL',
  'OTHER',
]

export const KIND_LABEL: Readonly<Record<VenueKind, TranslationKey>> = {
  RUSSIAN: 'venues.kind.russian',
  THAI: 'venues.kind.thai',
  SUSHI: 'venues.kind.sushi',
  EUROPEAN: 'venues.kind.european',
  COFFEE: 'venues.kind.coffee',
  BAR: 'venues.kind.bar',
  MASSAGE: 'venues.kind.massage',
  BEAUTY: 'venues.kind.beauty',
  FLOWERS: 'venues.kind.flowers',
  RESTAURANT: 'venues.category.restaurant',
  SPA: 'venues.category.spa',
  RENTAL: 'venues.category.rental',
  RETAIL: 'venues.category.retail',
  OTHER: 'venues.category.other',
}

/** На фильтре — короче: «Русская», а не «Русская кухня». */
export const KIND_CHIP: Readonly<Partial<Record<VenueKind, TranslationKey>>> = {
  RUSSIAN: 'venues.chip.russian',
  THAI: 'venues.chip.thai',
  EUROPEAN: 'venues.chip.european',
}
