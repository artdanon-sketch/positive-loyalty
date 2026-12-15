import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

/**
 * Есть ли в приложении шаг назад. `location.key === 'default'` — экран открыт первым
 * (ссылкой, после перезагрузки): шагать по истории некуда.
 */
export function useCanGoBack(): boolean {
  return useLocation().key !== 'default'
}

/**
 * «Назад» — шаг назад по истории приложения, а не новый переход на карту.
 *
 * Владелец 15.12.2026: «если делаю назад — должно происходить действие назад,
 * а не выход из приложения». Ссылка «← Карта» раньше КЛАЛА карту в историю
 * поверх «Заведений», и системное «назад» с карты возвращало в «Заведения».
 *
 * Шагать некуда (`useCanGoBack`) — идём на карту, заменяя текущую запись.
 */
export function useGoBack(fallback = '/'): () => void {
  const navigate = useNavigate()
  const canGoBack = useCanGoBack()

  return useCallback(() => {
    if (canGoBack) {
      void navigate(-1)
      return
    }
    void navigate(fallback, { replace: true })
  }, [canGoBack, fallback, navigate])
}
