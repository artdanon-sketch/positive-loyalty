import { ORDER_NUMBER_FRAGMENT, OrderTicketIssued } from '@positive/contracts'
import { useCallback, useState } from 'react'

import { openExternal } from '../../shared/native/open-external'
import { useSession } from '../../shared/session/session-context'

/**
 * «Заказать» — сайт заведения, уже знающий гостя. docs/02, раздел 5.6.11.
 *
 * Владелец 15.12.2026: гость нажимает «Заказать» — открывается сайт заведения
 * с его именем и телефоном, заказ помечен «из лояльности». Приложение берёт у
 * API одноразовый билет (`POST /guest/venues/:id/order-ticket`) и открывает
 * адрес сайта с `#lt=<билет>`; сайт сам меняет билет на гостя. Куда открывать
 * (окно в APK, тот же экран в Telegram, вкладка в вебе) — `openExternal`.
 *
 * БИЛЕТА НЕТ — ГОЛЫЙ АДРЕС. Сеть упала, API старше карты, гость не участник
 * заведения (список «Заведения»): открываем адрес сайта как раньше — заказ
 * возможен и без узнавания.
 *
 * `venueId` — заведение, где гость участник: только там билет может быть выдан;
 * `null` — сразу голый адрес, без лишнего запроса.
 *
 * `orderNumber` — открыть сайт сразу на этом заказе («Мои заказы»): номер едет рядом с
 * билетом, а сайт показывает заказ, только если он сделан с карты этого гостя.
 */
export function useOrderSite(
  venueId: string | null,
  url: string,
  orderNumber: number | null = null,
): { readonly open: () => void; readonly pending: boolean } {
  const { authPost, session } = useSession()
  const [pending, setPending] = useState(false)

  const open = useCallback(() => {
    if (pending) {
      return
    }
    setPending(true)

    const ticketPath =
      venueId === null || session === null
        ? null
        : `/guest/venues/${encodeURIComponent(venueId)}/order-ticket`
    const ticketUrl =
      ticketPath === null
        ? null
        : async (): Promise<string> => {
            const issued = (await authPost(ticketPath, {}, OrderTicketIssued)).url
            return orderNumber === null
              ? issued
              : `${issued}&${ORDER_NUMBER_FRAGMENT}=${String(orderNumber)}`
          }

    void openExternal(url, ticketUrl).finally(() => setPending(false))
  }, [authPost, orderNumber, pending, session, url, venueId])

  return { open, pending }
}
