import { z } from 'zod'

/**
 * «Заказать» из приложения: сайт заведения узнаёт гостя. docs/02, раздел 5.6.11.
 *
 * Владелец 15.12.2026: гость нажимает «Заказать» в карте — открывается сайт
 * заведения, уже знающий его имя и телефон, а заказ помечен «из лояльности».
 *
 * Как: приложение берёт у API одноразовый билет и открывает адрес сайта с
 * `#lt=<билет>`. Фрагмент, а не параметр: он не уходит на сервер сайта и не
 * попадает ни в его журналы, ни в Referer. Сайт своим ключом меняет билет на
 * данные гостя — один раз и в течение 120 секунд.
 */

/** Имя фрагмента адреса, в котором едет билет: `https://сайт/#lt=<билет>`. */
export const ORDER_TICKET_FRAGMENT = 'lt'

/** Сколько живёт билет. Гость открывает сайт сразу — двух минут хватает с запасом. */
export const ORDER_TICKET_TTL_SECONDS = 120

/** Ответ `POST /guest/venues/:venueId/order-ticket`: адрес сайта с билетом. */
export const OrderTicketIssued = z
  .object({
    url: z.url(),
  })
  .strict()
export type OrderTicketIssued = z.infer<typeof OrderTicketIssued>

/**
 * Тело `POST /integrations/site/order-ticket/redeem`. Билет — base64url
 * из 32 случайных байт (43 знака); границы шире, чтобы не связывать сайт
 * с точной длиной, но мусор отсекается сразу.
 */
export const RedeemOrderTicketInput = z
  .object({
    ticket: z
      .string()
      .min(32)
      .max(128)
      .regex(/^[A-Za-z0-9_-]+$/),
  })
  .strict()
export type RedeemOrderTicketInput = z.infer<typeof RedeemOrderTicketInput>

/** Что сайт узнаёт о госте. Ровно это — и ничего сверх (ни баллов, ни истории). */
export const RedeemedOrderTicket = z
  .object({
    membershipId: z.uuid(),
    name: z.string().nullable(),
    /** E.164: «+66…». У гостя, вошедшего через Google или Telegram, номера может не быть. */
    phone: z.string().nullable(),
    locale: z.string(),
    venue: z.object({ id: z.uuid(), name: z.string() }).strict(),
  })
  .strict()
export type RedeemedOrderTicket = z.infer<typeof RedeemedOrderTicket>
