import { z } from 'zod'

/**
 * «Мои промокоды» в приложении гостя (25.12.2026). docs/02, раздел 2.19.
 *
 * Промокоды создаются в POSitive (POSik → «Купоны»), там же лежат лимиты и остаток
 * подарочного баланса. Лояльность их НЕ хранит: спрашивает POSitive и показывает.
 *
 * Схемы ответов — не `.strict()`: список растёт полями («зал / доставка», получатель),
 * и приложение из APK прежней версии не должно на них падать.
 */

const Minor = z.number().int().nonnegative()
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const GuestPromoCodeStatus = z.enum(['active', 'upcoming', 'used', 'expired', 'ended'])
export type GuestPromoCodeStatus = z.infer<typeof GuestPromoCodeStatus>

export const GuestPromoCode = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  kind: z.enum(['pct', 'fixed', 'free', 'gift', 'balance']),
  percent: z.number().nullable(),
  amount: Minor.nullable(),
  /** От порога — `over`, ниже него — любое из `under`. */
  gift: z
    .object({ threshold: Minor, over: z.string().nullable(), under: z.array(z.string()) })
    .nullable(),
  minOrder: Minor,
  venues: z.array(z.string()),
  /** Дни заведения включительно, без времени. */
  startsOn: Day.nullable(),
  endsOn: Day.nullable(),
  status: GuestPromoCodeStatus,
  balance: z.object({ left: Minor, total: Minor, perOrderMax: Minor.nullable() }).nullable(),
  freeDelivery: z.boolean(),
  /** Можно ли вместе с баллами; нет — гость выбирает что-то одно. */
  withPoints: z.boolean(),
  firstOrderOnly: z.boolean(),
  /** Где код принимают: `till` — касса, `site` — сайт. Незнакомое место приложение не показывает. */
  channels: z.array(z.string()),
  /**
   * Вид заказа: `hall` — только в зале, `away` — только доставка, самовывоз и навынос.
   * Строкой, а не перечнем: незнакомое значение приложение из APK пропускает. Нет поля — везде.
   */
  scope: z.string().optional(),
  /** Где заказать с этим кодом через сайт: заведения гостя с адресом «Заказать». Нет поля — кнопки нет. */
  order: z.array(z.object({ venueId: z.string(), name: z.string(), url: z.string() })).optional(),
})
export type GuestPromoCode = z.infer<typeof GuestPromoCode>

export const GuestPromoCodes = z.object({
  /**
   * `off` — ни одно заведение гостя не на кассе POSitive: раздел прячем.
   * `down` — POSitive не ответила: говорим об этом, а не «промокодов нет».
   */
  state: z.enum(['ready', 'off', 'down']),
  items: z.array(GuestPromoCode),
})
export type GuestPromoCodes = z.infer<typeof GuestPromoCodes>

/** Ввод гостя: регистр и пробелы приводит POSitive, здесь — только разумная длина. */
export const ClaimPromoCodeInput = z.object({ code: z.string().trim().min(1).max(40) }).strict()
export type ClaimPromoCodeInput = z.infer<typeof ClaimPromoCodeInput>

export const PromoCodeProblem = z.enum([
  'not_found',
  'expired',
  'used',
  'bound_other',
  'need_phone',
  'too_many',
  'unavailable',
])
export type PromoCodeProblem = z.infer<typeof PromoCodeProblem>

/** Отказ — обычный ответ, а не ошибка запроса: причину словами гостя пишет приложение. */
export const ClaimPromoCodeResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), already: z.boolean(), item: GuestPromoCode }),
  z.object({ ok: z.literal(false), problem: PromoCodeProblem }),
])
export type ClaimPromoCodeResult = z.infer<typeof ClaimPromoCodeResult>

/** Касса POSitive: чьи промокоды искать после скана карты. Только серверу кассы. */
export const PosPromoGuest = z
  .object({
    /** Сам гость и карты, слитые с его картой. */
    guestIds: z.array(z.string()).min(1),
    membershipIds: z.array(z.string()),
    phone: z.string().nullable(),
  })
  .strict()
export type PosPromoGuest = z.infer<typeof PosPromoGuest>
