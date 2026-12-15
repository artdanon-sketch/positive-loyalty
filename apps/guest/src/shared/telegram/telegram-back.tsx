import { useEffect } from 'react'

import { useCanGoBack, useGoBack } from '../navigation/go-back'
import { insideTelegram, showTelegramBack } from './mini-app'

/**
 * «Назад» внутри Telegram — шаг назад по карте (владелец 15.12.2026). Кнопка в шапке
 * Telegram видна, только когда шагать есть куда: на главном экране «назад» закрывает
 * мини-приложение, как привык гость.
 *
 * Компонент, а не хук в `AppRoutes`: подписка на адрес перерисовывала бы всё дерево
 * маршрутов на каждом шаге, включая открытие листа кода.
 */
export function TelegramBack(): null {
  const canGoBack = useCanGoBack()
  const goBack = useGoBack()

  useEffect(() => {
    if (!canGoBack || !insideTelegram()) {
      return undefined
    }

    return showTelegramBack(goBack)
  }, [canGoBack, goBack])

  return null
}
