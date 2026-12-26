import { z } from 'zod'

import { VenueVertical } from './partnership.js'
import { VenueBrand } from './tenant-brand.js'
import { ProgramMode } from './tenant.js'
import { MapPoint, VenueCategory } from './venue-place.js'
import { VenueVisits } from './visit-card.js'
import { WelcomeOffer } from './welcome-offer.js'

/**
 * Вкладка «Заведения». docs/02, раздел 2.18 · картинку утвердил владелец 16.12.2026.
 *
 * ОТДЕЛЬНЫЙ ОТВЕТ, а не поля `GuestVenueDirectory`: тот читают стоящие сборки строгой схемой.
 * Здесь `.strict()` нет — поля можно добавлять.
 */
export const ListedVenue = z.object({
  tenantId: z.uuid(),
  brandName: z.string(),
  brand: VenueBrand,
  vertical: VenueVertical.catch('OTHER'),
  category: VenueCategory.nullable().catch(null),
  address: z.string().nullable(),
  point: MapPoint.nullable(),
  mode: ProgramMode,
  earnRate: z.number(),
  welcome: WelcomeOffer.nullable(),
  orderUrl: z.string().nullable(),
  /** null — отзывов нет. */
  rating: z.object({ average: z.number(), count: z.number().int().positive() }).nullable(),
  /** Баллы гостя здесь; null — он не участник. */
  points: z.number().int().nullable(),
  /** Акция, которая действует прямо сейчас и доступна этому гостю; null — такой нет. */
  offer: z
    .object({
      /** Названия по языкам: `{ ru: 'Завтраки −15%' }`. */
      title: z.record(z.string(), z.string()),
      /** «11:00» — до этого часа сегодня; null — без окна по часам. */
      until: z.string().nullable(),
    })
    .nullable(),
  /** Карточка посещений; null — её нет. Поля нет — сервер старше приложения. */
  visits: VenueVisits.nullable().optional(),
})

export type ListedVenue = z.infer<typeof ListedVenue>

export const VenueList = z.object({ items: z.array(ListedVenue) })

export type VenueList = z.infer<typeof VenueList>
