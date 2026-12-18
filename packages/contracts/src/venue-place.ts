import { z } from 'zod'

/** Чем заведение занимается — словами гостя, а не бухгалтерии (`VenueVertical`). */
export const VenueCategory = z.enum([
  'RUSSIAN',
  'THAI',
  'SUSHI',
  'EUROPEAN',
  'COFFEE',
  'BAR',
  'FLOWERS',
  'MASSAGE',
  'BEAUTY',
])

export type VenueCategory = z.infer<typeof VenueCategory>

/** Точка на карте. Пхукет и окрестности: опечатка в знаке увела бы заведение в океан. */
export const MapPoint = z.object({
  lat: z.number().min(-85).max(85),
  lng: z.number().min(-180).max(180),
})

export type MapPoint = z.infer<typeof MapPoint>

/** Категория и точка заведения. Бэк-офис, «Как вас видит гость». docs/02, раздел 2.18. */
export const VenuePlace = z.object({
  category: VenueCategory.nullable().catch(null),
  point: MapPoint.nullable(),
})

export type VenuePlace = z.infer<typeof VenuePlace>

export const VenuePlaceInput = z
  .object({ category: VenueCategory.nullable(), point: MapPoint.strict().nullable() })
  .strict()

export type VenuePlaceInput = z.infer<typeof VenuePlaceInput>

/**
 * Точка из того, что владелец скопировал: «7.9928, 98.2935» или ссылка Google Карт. null —
 * координат в тексте нет (короткая ссылка maps.app.goo.gl их не содержит).
 */
export function parseMapPoint(text: string): MapPoint | null {
  // В ссылке место — `!3d…!4d…`; `@…` — лишь середина экрана, она годится хуже.
  const found =
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/u.exec(text) ??
    /[?&](?:q|query|ll|destination)=(-?\d+\.\d+)(?:,|%2C)(?:\s|%20|\+)*(-?\d+\.\d+)/iu.exec(text) ??
    /@(-?\d+\.\d+),(-?\d+\.\d+)/u.exec(text) ??
    /^\s*\(?(-?\d+\.\d+)\s*[,; ]\s*(-?\d+\.\d+)\)?\s*$/u.exec(text)
  const point = MapPoint.safeParse({ lat: Number(found?.[1]), lng: Number(found?.[2]) })

  return found !== null && point.success ? point.data : null
}

/** Расстояние по прямой, метры. Считает телефон: где гость, сервер не знает. */
export function metersBetween(a: MapPoint, b: MapPoint): number {
  const rad = (degrees: number): number => (degrees * Math.PI) / 180
  const half =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2

  return 2 * 6_371_000 * Math.asin(Math.sqrt(half))
}
