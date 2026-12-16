import { z } from 'zod'

/**
 * Заказы гостя с сайтов заведений. docs/02, раздел 5.6.12.
 *
 * Владелец 15.12.2026: гость видит последние заказы, статусы заказа и оплаты прямо
 * в приложении, а уведомления приходят в Telegram и в приложение.
 *
 * Хозяин заказа — сайт (и касса за ним). Он присылает сюда СНИМОК заказа при каждом
 * изменении; мы храним последний и сами решаем, о чём написать гостю. Оплата,
 * подробности и чат остаются на сайте: приложение открывает его на нужном заказе.
 */

/** Что происходит с заказом. Порядок — как его проходит гость. */
export const GuestOrderStatus = z.enum([
  'NEW',
  'READ',
  'PICK_PAY',
  'AWAIT_PAY',
  'CONFIRMED',
  'COOKING',
  'COURIER',
  'DONE',
  'CANCELLED',
])
export type GuestOrderStatus = z.infer<typeof GuestOrderStatus>

/** Дальше с заказом уже ничего не произойдёт. Строка: статус бывает новее приложения. */
export const isFinishedOrder = (status: string): boolean =>
  status === 'DONE' || status === 'CANCELLED'

export const GuestOrderService = z.enum(['DELIVERY', 'PICKUP', 'DINE_IN'])
export type GuestOrderService = z.infer<typeof GuestOrderService>

export const GuestOrderItem = z
  .object({ name: z.string().min(1).max(120), qty: z.number().int().min(1).max(999) })
  .strict()
export type GuestOrderItem = z.infer<typeof GuestOrderItem>

/** Сколько строк состава храним: карточке хватает, а заказ на сто позиций её не раздует. */
export const GUEST_ORDER_ITEMS_MAX = 40

/**
 * Тело `POST /integrations/site/orders` — снимок заказа, сделанный сайтом.
 *
 * `asOf` — когда сайт прочитал заказ из своей базы. Вебхуки приходят вразнобой:
 * снимок старше сохранённого не применяется, иначе «курьер выехал» откатился бы
 * на «готовим».
 */
export const SiteOrderInput = z
  .object({
    membershipId: z.uuid(),
    number: z.number().int().min(1).max(2_000_000_000),
    asOf: z.iso.datetime({ offset: true }),
    status: GuestOrderStatus,
    /** Заведение просит согласовать замену: гость должен открыть заказ и ответить. */
    needsReply: z.boolean(),
    /** Деньги видны заведению. Выбранный, но не оплаченный способ — не оплата. */
    paid: z.boolean(),
    /** Сатанги. */
    total: z.number().int().min(0).max(1_000_000_000),
    items: z.array(GuestOrderItem).max(GUEST_ORDER_ITEMS_MAX),
    service: GuestOrderService.nullable(),
    prepMinutes: z.number().int().min(1).max(1440).nullable(),
    placedAt: z.iso.datetime({ offset: true }),
    dueAt: z.iso.datetime({ offset: true }).nullable(),
    /** Время последнего ответа персонала в чате заказа. `null` — не отвечали. */
    staffMessageAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict()
export type SiteOrderInput = z.infer<typeof SiteOrderInput>

export const SiteOrderAccepted = z.object({ ok: z.literal(true) }).strict()
export type SiteOrderAccepted = z.infer<typeof SiteOrderAccepted>

export const GUEST_ORDERS_PAGE = 20

export const GuestOrdersQuery = z
  .object({
    offset: z.coerce.number().int().min(0).max(10_000).default(0),
    limit: z.coerce.number().int().min(1).max(50).default(GUEST_ORDERS_PAGE),
  })
  .strict()
export type GuestOrdersQuery = z.infer<typeof GuestOrdersQuery>

/**
 * Заказ в ответе гостю.
 *
 * БЕЗ `.strict()` — СОЗНАТЕЛЬНО. Ответ разбирает приложение, а APK живёт на телефоне
 * месяцами: 16.12.2026 новое поле в строгом ответе сломало уже установленные сборки.
 * Лишние поля здесь молча отбрасываются, а `status` и `service` — строки, чтобы новый
 * статус на сервере не уронил весь список: незнакомый приложение покажет нейтрально.
 */
export const GuestOrderView = z.object({
  id: z.string(),
  tenantId: z.string(),
  venue: z.string(),
  /** Сайт заведения: там оплата, подробности и чат. `null` — сайт не задан. */
  orderUrl: z.string().nullable(),
  number: z.number().int(),
  status: z.string(),
  needsReply: z.boolean(),
  paid: z.boolean(),
  total: z.number().int(),
  items: z.array(z.object({ name: z.string(), qty: z.number().int() })),
  service: z.string().nullable(),
  prepMinutes: z.number().int().nullable(),
  placedAt: z.string(),
  dueAt: z.string().nullable(),
})
export type GuestOrderView = z.infer<typeof GuestOrderView>

export const GuestOrders = z.object({
  items: z.array(GuestOrderView),
  hasMore: z.boolean(),
})
export type GuestOrders = z.infer<typeof GuestOrders>

/** Имя фрагмента с номером заказа: `https://сайт/#lt=<билет>&lo=<номер>`. */
export const ORDER_NUMBER_FRAGMENT = 'lo'
