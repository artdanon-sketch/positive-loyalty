import type { MouseEvent, ReactElement } from 'react'

import { useT } from '../../../shared/i18n/i18n-context'
import { useOrderSite } from '../order-site'

/**
 * «Заказать» — сайт заведения (владелец 15.12.2026: заказ пока через сайт, родное меню
 * потом). Адрес задаёт заведение в бэк-офисе, сервер пропускает только https.
 *
 * Нажатие берёт у API одноразовый билет и открывает сайт с ним — сайт узнаёт гостя
 * (`order-site.ts`). Ссылка остаётся ссылкой: долгое нажатие и «открыть в новой
 * вкладке» ведут на голый адрес, без данных гостя.
 *
 * `venueId` — заведение, где гость участник; `null` — билета не будет (список
 * «Заведения» до вступления), открывается голый адрес.
 */
export function OrderLink({
  venueId,
  url,
  main = false,
  small = false,
  label,
  about,
}: {
  venueId: string | null
  url: string
  /** Главная: крупная тёмная кнопка под картой, а не вторая на плитке. */
  main?: boolean
  /** Карточка в «Заведениях»: небольшая обводкой. */
  small?: boolean
  label?: string
  /** Чей это заказ — читалке экрана, когда кнопок на странице много. */
  about?: string
}): ReactElement {
  const t = useT()
  const { open, pending } = useOrderSite(venueId, url)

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
      href={url}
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
