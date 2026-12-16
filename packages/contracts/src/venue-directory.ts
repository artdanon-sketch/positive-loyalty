import { z } from 'zod'

import { VenueVertical } from './partnership.js'
import { ProgramMode } from './tenant.js'
import { WelcomeOffer } from './welcome-offer.js'

/**
 * Список заведений в приложении гостя. docs/02, раздел 2.4.
 *
 * Только заведения, включившие показ (`DirectoryConfig`), и только то, что нужно
 * гостю, чтобы решить «вступать ли»: название, адрес, что он получит. Ни выручки,
 * ни числа гостей — это чужие коммерческие данные, а список видит любой вошедший.
 *
 * Тон карты сервер не присылает: его выводит из `tenantId` та же функция, что
 * красит карту заведения (`apps/guest/src/pages/card/venue-tone.ts`), — второй
 * источник цвета разошёлся бы с первым.
 */
export const DirectoryVenue = z
  .object({
    tenantId: z.uuid(),
    brandName: z.string(),
    /** Адрес из профиля заведения; null — не заполнен. */
    address: z.string().nullable(),
    /** CASHBACK — баллы с покупки, DISCOUNT — скидка сразу по той же ставке. */
    mode: ProgramMode,
    /** Ставка входного статуса (или базовая, если статусов нет), в процентах. */
    earnRate: z.number().min(0).max(50),
    /** Приветственный подарок новому гостю; null — заведение его не дарит. */
    welcome: WelcomeOffer.nullable(),
    /** Гость уже участник: кнопка «Вступить» не нужна. */
    joined: z.boolean(),
    /**
     * Сайт заведения для кнопки «Заказать» (order-link.ts); null — заказа из приложения нет.
     * Только в ответе `?detail=1`: строгая схема старых сборок приложения поля не знает.
     */
    orderUrl: z.string().nullable().optional(),
    /**
     * Вид заведения — фильтр категорий в «Заведениях». Только в ответе `?detail=2`:
     * APK 151 уже просит `detail=1` и разбирает его строгой схемой без этого поля.
     * `.catch`: вид, которого эта сборка не знает, — «другое».
     */
    vertical: VenueVertical.catch('OTHER').optional(),
  })
  .strict()

export type DirectoryVenue = z.infer<typeof DirectoryVenue>

export const GuestVenueDirectory = z
  .object({
    items: z.array(DirectoryVenue),
  })
  .strict()

export type GuestVenueDirectory = z.infer<typeof GuestVenueDirectory>
