import { z } from 'zod'

import type { GuestHistoryKind } from './guest-history.js'
import { GuestDish, GuestFavorite } from './receipt-dishes.js'

/**
 * Первый экран владельца и гости сети (26.12.2026). docs/02, раздел 5.1.4 и 5.2.6.
 *
 * Правила счёта — как в отчёте «Операции»: чек — начисление по чеку, отменённый не
 * считается. Гость, побывавший в двух заведениях, — один гость.
 *
 * Ответы без `.strict()`: их читают приложения, стоящие на телефонах, и новое поле
 * не должно их ломать.
 */

const Count = z.number().int().nonnegative()
const Minor = z.number().int().nonnegative()

export const OverviewPeriod = z.enum(['today', '7d', '30d'])
export type OverviewPeriod = z.infer<typeof OverviewPeriod>

export const OverviewQuery = z.object({ period: OverviewPeriod.default('today') }).strict()
export type OverviewQuery = z.infer<typeof OverviewQuery>

export const OverviewTotals = z.object({
  /** Разных гостей с чеком за период. */
  guests: Count,
  /** Из них пришли впервые. У сети — впервые во всю сеть. */
  newGuests: Count,
  /** Уже бывали раньше: `guests − newGuests`. */
  returned: Count,
  /** Сумма чеков с картой, сатанги. Не вся выручка заведения. */
  purchases: Minor,
  receipts: Count,
  pointsEarned: Minor,
  pointsSpent: Minor,
})
export type OverviewTotals = z.infer<typeof OverviewTotals>

export const OverviewDay = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  new: Count,
  returning: Count,
})
export type OverviewDay = z.infer<typeof OverviewDay>

/** Что произошло: смысл записи журнала или `JOINED` — вступил в программу. Строка: виды добавляются. */
export type OverviewEventKind = GuestHistoryKind | 'JOINED'

export const OverviewEvent = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  kind: z.string(),
  tenantId: z.string(),
  venue: z.string(),
  guestId: z.string(),
  guestName: z.string().nullable(),
  /** Знаковое, в баллах. */
  points: z.number().int(),
  /** Сумма чека, сатанги. */
  amount: Minor.nullable(),
  /** Название подарка. */
  title: z.string().nullable(),
})
export type OverviewEvent = z.infer<typeof OverviewEvent>

export const OverviewVenue = z.object({
  tenantId: z.string(),
  brandName: z.string(),
  totals: OverviewTotals,
})
export type OverviewVenue = z.infer<typeof OverviewVenue>

export const Overview = z.object({
  period: OverviewPeriod,
  totals: OverviewTotals,
  /** Баллы на руках у гостей. Общие баллы двух заведений посчитаны один раз. */
  pointsHeld: z.number().int(),
  /** Гостей в программе всего. */
  totalGuests: Count,
  /** Ряд для графика: семь дней для «Сегодня» и «7 дней», тридцать — для «30 дней». */
  days: z.array(OverviewDay),
  /** По заведениям. У одного заведения — оно само. */
  venues: z.array(OverviewVenue),
  /** Новые сверху. */
  events: z.array(OverviewEvent),
})
export type Overview = z.infer<typeof Overview>

export const NETWORK_GUESTS_PAGE = 20

export const NetworkGuestsQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).default(NETWORK_GUESTS_PAGE),
    offset: z.coerce.number().int().min(0).default(0),
    q: z.string().trim().max(64).optional(),
    /** Только гости этого заведения — одного из своих, иначе 404. */
    venue: z.string().min(1).max(64).optional(),
  })
  .strict()
export type NetworkGuestsQuery = z.infer<typeof NetworkGuestsQuery>

/** Гость в одном из заведений сети. */
export const NetworkGuestVenue = z.object({
  tenantId: z.string(),
  brandName: z.string(),
  visitsTotal: Count,
  spentTotal: Minor,
  lastVisitAt: z.iso.datetime().nullable(),
})
export type NetworkGuestVenue = z.infer<typeof NetworkGuestVenue>

export const NetworkGuestRow = z.object({
  guestId: z.uuid(),
  displayName: z.string().nullable(),
  phone: z.string().nullable(),
  /** Все баллы гостя у этого владельца; общие посчитаны один раз. */
  points: z.number().int(),
  lastVisitAt: z.iso.datetime().nullable(),
  venues: z.array(NetworkGuestVenue),
})
export type NetworkGuestRow = z.infer<typeof NetworkGuestRow>

export const NetworkGuestsList = z.object({
  items: z.array(NetworkGuestRow),
  /** Гостей под выбранный фильтр. */
  total: Count,
  /** Под тот же поиск: во всей сети и в каждом заведении. */
  all: Count,
  venues: z.array(z.object({ tenantId: z.string(), brandName: z.string(), guests: Count })),
})
export type NetworkGuestsList = z.infer<typeof NetworkGuestsList>

export const NetworkGuestCardQuery = z
  .object({ locale: z.enum(['ru', 'en', 'th', 'zh']).default('ru') })
  .strict()
export type NetworkGuestCardQuery = z.infer<typeof NetworkGuestCardQuery>

/** Запись журнала, `COUPON` — выданный подарок, `ORDER` — заказ с сайта. */
export type NetworkTimelineKind = GuestHistoryKind | 'COUPON' | 'ORDER'

export const NetworkTimelineItem = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  kind: z.string(),
  tenantId: z.string(),
  points: z.number().int(),
  /** Чек или заказ, сатанги. */
  amount: Minor.nullable(),
  title: z.string().nullable(),
  /** Операцию отменили. */
  reversed: z.boolean(),
  /** Номер заказа с сайта — у заказа и у чека, которым его пробили. */
  orderNumber: z.number().int().nullable(),
  /** Состав заказа с сайта. У чека кассы он в `dishes`. */
  items: z.array(z.object({ name: z.string(), qty: z.number().int() })),
  /** Блюда чека. Нет поля — касса состава не прислала: чек старше 26.12.2026 или другой кассы. */
  dishes: z.array(GuestDish).optional(),
})
export type NetworkTimelineItem = z.infer<typeof NetworkTimelineItem>

/** Кошелёк баллов: одно заведение или несколько с общими баллами. */
export const NetworkWallet = z.object({
  points: z.number().int(),
  venues: z.array(z.string()),
})
export type NetworkWallet = z.infer<typeof NetworkWallet>

export const NetworkGuestCard = z.object({
  guestId: z.uuid(),
  displayName: z.string().nullable(),
  phone: z.string().nullable(),
  /** Первый визит в любое из заведений. */
  since: z.iso.datetime().nullable(),
  visitsTotal: Count,
  spentTotal: Minor,
  /** Сатанги. null — визитов не было. */
  averageCheck: Minor.nullable(),
  wallets: z.array(NetworkWallet),
  venues: z.array(NetworkGuestVenue),
  /** Новые сверху. */
  timeline: z.array(NetworkTimelineItem),
  /** Показано не всё. */
  timelineTruncated: z.boolean(),
  /** По заведениям, частые сверху; взятое однажды — ещё не любимое. */
  favorites: z.array(GuestFavorite).optional(),
})
export type NetworkGuestCard = z.infer<typeof NetworkGuestCard>
