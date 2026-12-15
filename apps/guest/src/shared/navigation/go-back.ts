import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

/**
 * Есть ли в приложении шаг назад: номер записи в истории (`idx`, его кладёт React
 * Router в `history.state`) больше нуля.
 *
 * НЕ `location.key !== 'default'`, как было до 16.12.2026: вкладки нижнего меню
 * переходят с `replace`, и после первого же переключения ключ уже не 'default', а шаг
 * назад вёл ЗА пределы приложения — «Открыть карту» в «Заведениях» уводило на страницу
 * до него, кнопка «назад» Telegram закрывала мини-приложение (ревью, находка 1).
 */
export function useCanGoBack(): boolean {
  // location — подписка на смену адреса: без неё хук не пересчитался бы.
  useLocation()
  const idx = (window.history.state as { idx?: unknown } | null)?.idx
  return typeof idx === 'number' && idx > 0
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
