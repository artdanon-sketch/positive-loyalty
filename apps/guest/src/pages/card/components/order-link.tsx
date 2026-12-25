import type { MouseEvent, ReactElement } from 'react'

import { useT } from '../../../shared/i18n/i18n-context'
import { withPromo } from '../../../shared/order/embed'
import { useOrderSite } from '../../../shared/order/order-site'

/**
 * «Заказать» — сайт заведения (владелец 15.12.2026: заказ пока через сайт, родное меню
 * потом). Адрес задаёт заведение в бэк-офисе, сервер пропускает только https.
 *
 * Нажатие открывает меню сайта на экране приложения, сайт узнаёт гостя по одноразовому
 * билету (`shared/order/order-site.ts`). Ссылка остаётся ссылкой: долгое нажатие и «открыть в новой
 * вкладке» ведут на голый адрес, без данных гостя.
 *
 * `venueId` — заведение, где гость участник; `null` — билета не будет (список
 * «Заведения» до вступления), открывается голый адрес.
 */
export function OrderLink({
  venueId,
  url,
  name,
  main = false,
  small = false,
  label,
  about,
  promo,
}: {
  venueId: string | null
  url: string
  /** Название заведения — заголовок экрана с меню. */
  name: string
  /** Главная: крупная тёмная кнопка под картой, а не вторая на плитке. */
  main?: boolean
  /** Карточка в «Заведениях»: небольшая обводкой. */
  small?: boolean
  label?: string
  /** Чей это заказ — читалке экрана, когда кнопок на странице много. */
  about?: string
  /** Промокод гостя — сайт применит его в корзине. */
  promo?: string
}): ReactElement {
  const t = useT()
  const { open, pending } = useOrderSite({ url, name, venueId, orderNumber: null, promo })

  const onClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    // Ctrl/Cmd/Shift-клик и средняя кнопка — как у любой ссылки: голый адрес.
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return
    }
    event.preventDefault()
    open()
  }

  return (
    <a
      className={main ? 'order-main' : small ? 'order-small' : 'venue-card__order'}
      href={withPromo(url, promo)}
      target="_blank"
      rel="noopener noreferrer"
      aria-busy={pending}
      aria-label={about === undefined ? undefined : `${label ?? t('order.action')}: ${about}`}
      onClick={onClick}
    >
      {label ?? t('order.action')}
    </a>
  )
}
