import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n/i18n-context'

/**
 * «Заказать» — сайт заведения (владелец 15.12.2026: заказ пока через сайт, родное меню
 * потом). Адрес задаёт заведение в бэк-офисе, сервер пропускает только https.
 *
 * Обычная ссылка, как «Обновить» плашки обновления: в приложении для Android оболочка
 * отдаёт чужой адрес системному браузеру, в вебе — новая вкладка, карта остаётся.
 * Ни телефона, ни других данных гостя в адрес не добавляем — и адрес, откуда пришли,
 * сайту не отдаём (`noreferrer`).
 */
export function OrderLink({ url }: { url: string }): ReactElement {
  const t = useT()

  return (
    <a className="venue-card__order" href={url} target="_blank" rel="noopener noreferrer">
      {t('order.action')}
    </a>
  )
}
