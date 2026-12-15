import { OrderTicketIssued } from '@positive/contracts'
import { useCallback, useRef, useState } from 'react'

import { isNativeApp } from '../../shared/config/platform'
import { isInAppBrowserAvailable, openInAppBrowser } from '../../shared/native/in-app-browser'
import { useSession } from '../../shared/session/session-context'
import { insideTelegram } from '../../shared/telegram/mini-app'

/**
 * «Заказать» — сайт заведения, уже знающий гостя. docs/02, раздел 5.6.11.
 *
 * Владелец 15.12.2026: гость нажимает «Заказать» — открывается сайт заведения
 * с его именем и телефоном, заказ помечен «из лояльности». Приложение берёт у
 * API одноразовый билет (`POST /guest/venues/:id/order-ticket`) и открывает
 * адрес сайта с `#lt=<билет>`; сайт сам меняет билет на гостя.
 *
 * КУДА ОТКРЫВАТЬ:
 *  • APK с модулем `@capacitor/browser` — окно внутри приложения (Custom Tabs);
 *  • Telegram Mini App и APK без модуля — переход в том же окне: Telegram держит
 *    страницу в своём окне, а старая оболочка APK отдаёт чужой адрес системному
 *    браузеру;
 *  • веб — новая вкладка, карта остаётся.
 *
 * БИЛЕТА НЕТ — ГОЛЫЙ АДРЕС. Сеть упала, API старше карты, гость не участник
 * заведения (список «Заведения»): открываем адрес сайта как раньше — заказ
 * возможен и без узнавания.
 */

export type OrderSiteTarget = 'in-app' | 'same-window' | 'new-tab'

export function orderSiteTarget(): OrderSiteTarget {
  if (isNativeApp()) {
    return isInAppBrowserAvailable() ? 'in-app' : 'same-window'
  }
  return insideTelegram() ? 'same-window' : 'new-tab'
}

/**
 * Открыть сайт: адрес с билетом, а если его не дали — голый.
 *
 * Новую вкладку открываем ДО запроса, синхронно в обработчике нажатия: окно,
 * открытое после `await`, браузер считает всплывающим и блокирует. Вкладке
 * сразу обрываем связь с картой (`opener = null`), как делал `noopener`.
 */
export async function openOrderSite(
  bareUrl: string,
  ticketUrl: (() => Promise<string>) | null,
  target: OrderSiteTarget = orderSiteTarget(),
): Promise<void> {
  const tab = target === 'new-tab' ? window.open('about:blank', '_blank') : null
  if (tab !== null) {
    tab.opener = null
  }

  const url = ticketUrl === null ? bareUrl : await ticketUrl().catch(() => bareUrl)

  if (target === 'in-app' && (await openInAppBrowser(url))) {
    return
  }
  if (tab !== null) {
    tab.location.replace(url)
    return
  }
  if (target === 'new-tab') {
    // Вкладку не дали (запрет всплывающих окон) — хоть так.
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  window.location.assign(url)
}

/**
 * Нажатие «Заказать». `venueId` — заведение, где гость участник: только там
 * билет может быть выдан; `null` — сразу голый адрес, без лишнего запроса.
 */
export function useOrderSite(
  venueId: string | null,
  url: string,
): { readonly open: () => void; readonly pending: boolean } {
  const { authPost, session } = useSession()
  const [pending, setPending] = useState(false)
  const busy = useRef(false)

  const open = useCallback(() => {
    if (busy.current) {
      return
    }
    busy.current = true
    setPending(true)

    const ticketUrl =
      venueId === null || session === null
        ? null
        : async () =>
            (
              await authPost(
                `/guest/venues/${encodeURIComponent(venueId)}/order-ticket`,
                {},
                OrderTicketIssued,
              )
            ).url

    void openOrderSite(url, ticketUrl).finally(() => {
      busy.current = false
      setPending(false)
    })
  }, [authPost, session, url, venueId])

  return { open, pending }
}
