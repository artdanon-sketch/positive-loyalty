import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

import { useCanGoBack, useGoBack } from '../navigation/go-back'
import { ORDER_PATH } from '../order/embed'
import { insideTelegram, showTelegramBack } from './mini-app'
import { pressTelegramBack } from './use-telegram-back'

/**
 * «Назад» внутри Telegram — шаг назад по карте (владелец 15.12.2026). Кнопка в шапке
 * Telegram видна, только когда шагать есть куда: на главном экране «назад» закрывает
 * мини-приложение, как привык гость.
 *
 * Компонент, а не хук в `AppRoutes`: подписка на адрес перерисовывала бы всё дерево
 * маршрутов на каждом шаге, включая открытие листа кода.
 *
 * На экране заказа кнопка есть всегда: своей полоски «назад» там нет (`order-screen.tsx`).
 */
export function TelegramBack(): null {
  const canGoBack = useCanGoBack()
  const goBack = useGoBack()
  const onOrder = useLocation().pathname === ORDER_PATH
  const visible = canGoBack || onOrder

  useEffect(() => {
    if (!visible || !insideTelegram()) {
      return undefined
    }

    return showTelegramBack(() => {
      pressTelegramBack(goBack)
    })
  }, [goBack, visible])

  return null
}
