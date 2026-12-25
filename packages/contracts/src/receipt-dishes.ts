import { z } from 'zod'

/**
 * Состав чека гостя. docs/02, раздел 3.5б. Владелец 26.12.2026: «видеть где кто когда ел»,
 * «и блюда по каждому чеку тоже делаем».
 *
 * ТОЛЬКО ДЛЯ ПОКАЗА. Баллы, суммы и визиты считаются по чеку, как и раньше. Поэтому состав
 * идёт своим вызовом после проведения, а не полем в `commit`: сбой здесь не может ни
 * задержать, ни отменить начисление.
 */

/** Строк в чеке: банкет на сотню позиций — предел, а не повод раздуть карточку. */
export const RECEIPT_DISHES_MAX = 100

export const ReceiptDish = z
  .object({
    /** Блюдо в меню кассы — на будущее: имя в чеке со временем меняется, оно нет. */
    dishId: z.string().min(1).max(64).optional(),
    /** Как в чеке, все языки через черту: «Борщ | Borsch». Архивное блюдо остаётся под этим именем. */
    name: z.string().trim().min(1).max(200),
    /** Дробное у блюд на вес. */
    qty: z.number().positive().max(100_000),
    /** Строка чека со своей скидкой, минорные. Скидка на весь чек по строкам не разносится. */
    sum: z.number().int().nonnegative().max(2_147_483_647),
    /** Вариант и добавки: «Большая», «Без лука». */
    options: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
    /** Общее блюдо раздельного счёта: заказали на всех, а не лично этот гость. */
    shared: z.literal(true).optional(),
    /** Кухня соседнего заведения — его имя. */
    from: z.string().trim().min(1).max(80).optional(),
  })
  .strict()

export type ReceiptDish = z.infer<typeof ReceiptDish>

/**
 * `PUT /v1/pos/transactions/:transactionId/dishes` — снимок состава ЦЕЛИКОМ: повтор ничего
 * не задваивает, а после частичного возврата касса присылает то, что осталось.
 */
export const PutReceiptDishesInput = z
  .object({
    /** Чек пробит по заказу с сайта: в ленте гостя это одна еда, а не две. */
    siteOrderNo: z.number().int().positive().max(2_147_483_647).nullable(),
    items: z.array(ReceiptDish).max(RECEIPT_DISHES_MAX),
  })
  .strict()

export type PutReceiptDishesInput = z.infer<typeof PutReceiptDishesInput>

export const PutReceiptDishesResult = z
  .object({ transactionId: z.uuid(), saved: z.number().int().nonnegative() })
  .strict()

export type PutReceiptDishesResult = z.infer<typeof PutReceiptDishesResult>

/** Блюдо в карточке гостя: имена уже на языке того, кто смотрит. */
export const GuestDish = z.object({
  name: z.string(),
  qty: z.number(),
  options: z.array(z.string()),
  shared: z.boolean(),
  from: z.string().nullable(),
})
export type GuestDish = z.infer<typeof GuestDish>

/** Что гость берёт чаще: в скольких чеках заведения блюдо встретилось. */
export const GuestFavorite = z.object({
  tenantId: z.string(),
  name: z.string(),
  times: z.number().int().positive(),
})
export type GuestFavorite = z.infer<typeof GuestFavorite>
