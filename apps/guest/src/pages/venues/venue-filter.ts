import { metersBetween } from '@positive/contracts'
import type { ListedVenue, MapPoint } from '@positive/contracts'

import type { Locale, TranslationKey } from '../../shared/i18n/dictionaries'

import { kindOf } from './venue-kind'
import type { VenueKind } from './venue-kind'

export interface VenueFilter {
  readonly query: string
  readonly kind: VenueKind | null
  /** «Сейчас есть акция». */
  readonly offers: boolean
}

/** Поиск — по названию и адресу, без регистра. */
export function filterVenues(
  items: readonly ListedVenue[],
  { query, kind, offers }: VenueFilter,
): ListedVenue[] {
  const needle = query.trim().toLocaleLowerCase()
  return items.filter(
    (item) =>
      (kind === null || kindOf(item) === kind) &&
      (!offers || item.offer !== null) &&
      (needle === '' ||
        item.brandName.toLocaleLowerCase().includes(needle) ||
        (item.address ?? '').toLocaleLowerCase().includes(needle)),
  )
}

/** Сколько метров до заведения; null — гость не показал, где он, или точки у заведения нет. */
export const distanceTo = (venue: ListedVenue, from: MapPoint | null): number | null =>
  from === null || venue.point === null ? null : metersBetween(from, venue.point)

/** Ближние сверху. Заведения без точки — в конце, в прежнем порядке. */
export const byDistance = (items: readonly ListedVenue[], from: MapPoint): ListedVenue[] =>
  [...items].sort(
    (a, b) => (distanceTo(a, from) ?? Infinity) - (distanceTo(b, from) ?? Infinity) || 0,
  )

/** «350 м», «1,2 км», «12 км». До пятидесяти метров не точнит и сам телефон. */
export function distanceText(meters: number, locale: Locale): string {
  const near = meters < 975
  const value = near ? Math.max(50, Math.round(meters / 50) * 50) : meters / 1_000

  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: near ? 'meter' : 'kilometer',
    maximumFractionDigits: !near && value < 9.95 ? 1 : 0,
  }).format(value)
}

/** «На карте» — поиск Google Maps по названию и адресу; адреса нет — по точке. */
export const mapUrl = (venue: {
  readonly brandName: string
  readonly address: string | null
  readonly point?: MapPoint | null
}): string => {
  const place =
    venue.address === null && venue.point != null
      ? `${String(venue.point.lat)},${String(venue.point.lng)}`
      : `${venue.brandName} ${venue.address ?? ''}`.trim()

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`
}

/** Название акции на языке гостя; перевода нет — английское, русское, любое. */
export const offerTitle = (title: Readonly<Record<string, string>>, locale: Locale): string =>
  title[locale] ?? title['en'] ?? title['ru'] ?? Object.values(title)[0] ?? ''

/** Ставка заведения словами: «5% баллами с каждой покупки» или «Скидка 7% сразу на чек». */
export const venueRateText = (
  venue: Pick<ListedVenue, 'mode' | 'earnRate'>,
  t: (key: TranslationKey) => string,
  percent: (value: number) => string,
): string =>
  t(venue.mode === 'DISCOUNT' ? 'venues.rate.discount' : 'venues.rate.cashback').replace(
    '{rate}',
    percent(venue.earnRate),
  )
