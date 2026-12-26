import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { useCanGoBack } from '../../shared/navigation/go-back'
import { ORDER_PATH } from '../../shared/order/embed'

const STEP_MS = 300
const MAX_STEPS = 8

/**
 * Уйти с экрана заказа целиком. Одного шага назад может не хватить: сайт во фрейме кладёт в
 * ОБЩУЮ историю свои записи (открытое блюдо, лист корзины), и шаг закрыл бы только их. Поэтому
 * шагаем, пока экран не сменится: сменился — компонент снят, таймер погашен.
 *
 * Сюда же ведёт стрелка в шапке Telegram: своей полоски там нет (27.12.2026). Системное «назад»
 * в APK и браузере сюда не идёт: оно закрывает слои по одному.
 */
export function useLeave(): { readonly leave: () => void; readonly leaving: boolean } {
  const navigate = useNavigate()
  const canGoBack = useCanGoBack()
  const [leaving, setLeaving] = useState(false)
  const timer = useRef(0)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const leave = useCallback(() => {
    if (leaving) {
      return
    }
    setLeaving(true)
    const step = (left: number): void => {
      if (left === 0 || !canGoBack) {
        void navigate('/', { replace: true })
        return
      }
      void navigate(-1)
      timer.current = window.setTimeout(() => {
        // Адрес сменился, а экран ещё рисуется (медленный телефон) — второй шаг увёл бы дальше карты.
        if (window.location.pathname === ORDER_PATH) {
          step(left - 1)
        }
      }, STEP_MS)
    }
    step(MAX_STEPS)
  }, [canGoBack, leaving, navigate])

  return { leave, leaving }
}
