import type { ReactElement } from 'react'
import { Navigate, useLocation } from 'react-router-dom'

import { orderTarget } from '../../shared/order/embed'
import { useNativePushSession } from '../../shared/push/use-native-push'
import { OrderScreen } from './components/order-screen'

/**
 * Меню заведения на экране приложения (владелец 25.12.2026). Во весь экран, без нижнего меню.
 * Открыли адрес руками — показывать нечего, идём на карту.
 */
export function Page(): ReactElement {
  const target = orderTarget(useLocation().state)
  // Экран вне каркаса, а нажатие на «заказ готовится» должно работать и здесь.
  useNativePushSession()

  return target === null ? <Navigate to="/" replace /> : <OrderScreen target={target} />
}
