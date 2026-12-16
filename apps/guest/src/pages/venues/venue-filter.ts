import type { DirectoryVenue, VenueVertical } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n/dictionaries'

export const VERTICALS: readonly VenueVertical[] = [
  'RESTAURANT',
  'SPA',
  'RENTAL',
  'RETAIL',
  'OTHER',
]

export const VERTICAL_LABEL: Readonly<Record<VenueVertical, TranslationKey>> = {
  RESTAURANT: 'venues.category.restaurant',
  SPA: 'venues.category.spa',
  RENTAL: 'venues.category.rental',
  RETAIL: 'venues.category.retail',
  OTHER: 'venues.category.other',
}

/** Поиск по названию и адресу, без регистра; категория — вид заведения из профиля. */
export function filterVenues(
  items: readonly DirectoryVenue[],
  query: string,
  vertical: VenueVertical | null,
): DirectoryVenue[] {
  const needle = query.trim().toLocaleLowerCase()
  return items.filter(
    (item) =>
      (vertical === null || (item.vertical ?? 'OTHER') === vertical) &&
      (needle === '' ||
        item.brandName.toLocaleLowerCase().includes(needle) ||
        (item.address ?? '').toLocaleLowerCase().includes(needle)),
  )
}

/**
 * «На карте» — поиск Google Maps по названию и адресу. Координат у заведений нет;
 * общий экран-карта, как у UDS, появится вместе с ними.
 */
export const mapUrl = (venue: DirectoryVenue): string =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${venue.brandName} ${venue.address ?? ''}`.trim(),
  )}`

/** Ставка заведения словами: «5% баллами с каждой покупки» или «Скидка 7% сразу на чек». */
export const venueRateText = (
  venue: Pick<DirectoryVenue, 'mode' | 'earnRate'>,
  t: (key: TranslationKey) => string,
  percent: (value: number) => string,
): string =>
  t(venue.mode === 'DISCOUNT' ? 'venues.rate.discount' : 'venues.rate.cashback').replace(
    '{rate}',
    percent(venue.earnRate),
  )
