import { VenuePlace } from '@positive/contracts'

export interface PlaceRow {
  readonly category: string | null
  readonly lat: number | null
  readonly lng: number | null
}

/** Строка базы → категория и точка. Нет одной координаты — нет и точки. */
export const toVenuePlace = (row: PlaceRow | null | undefined): VenuePlace =>
  VenuePlace.parse({
    category: row?.category ?? null,
    point: row?.lat == null || row.lng == null ? null : { lat: row.lat, lng: row.lng },
  })
