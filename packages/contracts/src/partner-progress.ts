import { z } from 'zod'

/**
 * Сколько новых гостей осталось до денежного партнёрства — полоса в «Друзьях».
 * ТЗ владельца 16.12.2026, раздел 9: «Вы пригласили 12 из 15 новых гостей…».
 *
 * `GET /guest/partner-progress`. Считает сервер по правилам партнёрской программы: одна сеть
 * на все заведения, новый гость, оплаченный заказ. Поэтому `came` может не совпасть с «пришли»
 * из «Моей сети» — там друзья одного заведения.
 *
 * Без `.strict()`: ответ читают сборки на телефонах.
 */
export const PartnerProgress = z.object({
  /**
   * COUNTING — копит; READY — порог набран, партнёрство предлагаем; PARTNER — уже партнёр,
   * баллов за новых гостей больше нет; OFF — программа выключена.
   */
  state: z.enum(['COUNTING', 'READY', 'PARTNER', 'OFF']),
  came: z.number().int().nonnegative(),
  need: z.number().int().positive(),
})

export type PartnerProgress = z.infer<typeof PartnerProgress>
