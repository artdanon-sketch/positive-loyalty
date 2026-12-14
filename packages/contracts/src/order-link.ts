import { z } from 'zod'

import { OrderingConfig } from './tenant.js'

/**
 * «Заказать» в приложении гостя — адрес сайта заведения. docs/02, разделы 2.1, 2.4 и 5.6.10.
 *
 * Владелец 15.12.2026: заказ из приложения — пока через сайт заведения (kefir.asia,
 * thainuki.asia, встроенный сайт Избы), родное меню — потом.
 *
 * ХРАНИТСЯ В ПРЕЖНЕМ КЛЮЧЕ `ordering` (`OrderingConfig`, docs/01 раздел 4.3): режим
 * `EXTERNAL_LINK` и `url`. Ключ и его поля старый API знает — откат API не ломает
 * разбор настроек, в отличие от нового ключа (урок «Заведений», 14.12.2026).
 *
 * ТОЛЬКО HTTPS И ДОМЕН. Адрес открывает телефон гостя: `javascript:`, `http:` (подмена
 * в чужом Wi-Fi), голый IP и `логин@хост` (адрес, который выглядит как один сайт, а ведёт
 * на другой) отвергаются при сохранении — и ещё раз при выдаче гостю, если в базе
 * окажется что-то записанное в обход экрана.
 *
 * ДАННЫХ ГОСТЯ В АДРЕСЕ НЕТ: приложение открывает адрес как есть, телефон не дописывает.
 * Баллы за заказ касса находит сама по телефону заказа.
 */
export const OrderUrl = z
  .string()
  .trim()
  .max(300, 'Слишком длинный адрес')
  .pipe(
    z.url({
      protocol: /^https$/,
      hostname: z.regexes.domain,
      error: 'Адрес сайта — https://… с именем сайта',
    }),
  )
  .refine((value) => !/^https:\/\/[^/?#]*@/i.test(value), {
    error: 'В адресе не должно быть логина',
  })

/** Что владелец сохраняет из бэк-офиса: адрес или `null` — кнопки «Заказать» нет. */
export const OrderLinkSettings = z
  .object({
    url: OrderUrl.nullable(),
  })
  .strict()

export type OrderLinkSettings = z.infer<typeof OrderLinkSettings>

/**
 * Адрес кнопки «Заказать» из настроек заведения: только режим «внешняя ссылка»
 * и только адрес, прошедший ту же проверку, что при сохранении. Иначе `null`.
 */
export const orderUrlOf = (ordering: OrderingConfig): string | null => {
  if (ordering.mode !== 'EXTERNAL_LINK' || ordering.url === undefined) {
    return null
  }

  const url = OrderUrl.safeParse(ordering.url)

  return url.success ? url.data : null
}

/** То же из сырой настройки `ordering` (строка базы): неразборчивая — кнопки нет. */
export const orderUrlFrom = (ordering: unknown): string | null => {
  const parsed = OrderingConfig.safeParse(ordering ?? {})

  return parsed.success ? orderUrlOf(parsed.data) : null
}
