import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { useCanGoBack } from '../../shared/navigation/go-back'

const STEP_MS = 300
const MAX_STEPS = 8

/**
 * Уйти с экрана заказа целиком. Одного шага назад может не хватить: сайт во фрейме кладёт в
 * ОБЩУЮ историю свои записи (открытое блюдо, лист корзины), и шаг закрыл бы только их. Поэтому
 * шагаем, пока экран не сменится: сменился — компонент снят, таймер погашен.
 *
 * Системное «назад» и кнопка Telegram сюда не идут: они как раз закрывают слои по одному.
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
        step(left - 1)
      }, STEP_MS)
    }
    step(MAX_STEPS)
  }, [canGoBack, leaving, navigate])

  return { leave, leaving }
}
