import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { openExternal } from '../native/open-external'
import { embedOrigin, frameRefused, ORDER_PATH, withPromo, type OrderTarget } from './embed'
import { useOrderTicket } from './use-order-ticket'

/**
 * «Заказать» — сайт заведения, уже знающий гостя. docs/02, раздел 5.6.11.
 *
 * Владелец 25.12.2026: «при клике заказать открывается сайт, а можно ли чтобы прямо как в
 * приложении это было или в самом тг» — меню сайта открывается на экране приложения
 * (`/order`). Меню, цены и оплата остаются сайта, своей корзины у приложения нет.
 *
 * САЙТ ВСТРАИВАНИЕ НЕ УМЕЕТ или недавно отказал — прежний путь: одноразовый билет
 * (`#lt=<билет>`) и отдельное окно (`openExternal`). Билета нет (сеть, API старше карты) —
 * голый адрес: заказ возможен и без узнавания.
 *
 * `venueId: null` — гость не участник (список «Заведения»), билет не спрашиваем.
 * `orderNumber` — открыть сразу этот заказ («Мои заказы»).
 */
export function useOrderSite({ url, name, venueId, orderNumber, promo }: OrderTarget): {
  readonly open: () => void
  readonly pending: boolean
} {
  const navigate = useNavigate()
  const ticket = useOrderTicket(venueId, orderNumber)
  const [pending, setPending] = useState(false)

  const open = useCallback(() => {
    if (pending) {
      return
    }
    const origin = embedOrigin(url)
    if (origin !== null && !frameRefused(origin)) {
      const target: OrderTarget = { url, name, venueId, orderNumber, promo }
      void navigate(ORDER_PATH, { state: target })
      return
    }
    setPending(true)
    const issue =
      ticket === null ? null : async (): Promise<string> => withPromo(await ticket(), promo)
    void openExternal(withPromo(url, promo), issue).finally(() => setPending(false))
  }, [name, navigate, orderNumber, pending, promo, ticket, url, venueId])

  return { open, pending }
}
