import { useLocation } from 'react-router-dom'

import { useCanGoBack, useGoBack } from '../navigation/go-back'
import { ORDER_PATH } from '../order/embed'
import { telegramHeadHasBack } from './mini-app'
import { useTelegramBack } from './use-telegram-back'

/**
 * «Назад» внутри Telegram — шаг назад по карте (владелец 15.12.2026). Кнопка в шапке
 * Telegram видна, только когда шагать есть куда: на главном экране «назад» закрывает
 * мини-приложение, как привык гость.
 *
 * Компонент, а не хук в `AppRoutes`: подписка на адрес перерисовывала бы всё дерево
 * маршрутов на каждом шаге, включая открытие листа кода.
 *
 * На экране заказа кнопкой распоряжается сам экран (`order-screen.tsx`): два обработчика
 * сработали бы оба.
 */
export function TelegramBack(): null {
  const canGoBack = useCanGoBack()
  const goBack = useGoBack()

  const orderOwnsBack = useLocation().pathname === ORDER_PATH && telegramHeadHasBack()

  useTelegramBack(canGoBack && !orderOwnsBack ? goBack : null)

  return null
}
