import { z } from 'zod'

/**
 * Ошибка на телефоне гостя — для нашего журнала. docs/02, раздел 2.17.
 *
 * Гость видит картинку, объяснение и короткий номер; что сломалось на самом деле, пишем
 * сюда. ЛИЧНОГО НЕТ: ни токена, ни имени, ни телефона, ни значений из ответа — только адрес
 * запроса без параметров и названия полей.
 *
 * Без `.strict()`: сообщение об ошибке не должно отвергаться из-за лишнего поля.
 */
export const ClientErrorInput = z.object({
  ref: z.string().regex(/^[0-9A-Z]{4,8}$/),
  app: z.enum(['guest', 'owner', 'cashier']),
  kind: z.enum(['stale', 'server', 'other', 'crash']),
  /** Сборка приложения; null — веб. */
  build: z.number().int().positive().nullable(),
  screen: z.string().max(120),
  detail: z.string().max(600),
})

export type ClientErrorInput = z.infer<typeof ClientErrorInput>
