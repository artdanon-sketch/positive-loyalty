import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useT } from '../../../shared/i18n/i18n-context'
import { isActiveOrder, needsGuest, statusLabel } from '../../orders/order-status'
import { useOrders } from '../hooks'

/**
 * Заказ в работе — первой строкой главной: гость, который ждёт еду, открывает
 * приложение ради неё. Заказов нет, API старше карты, ошибка — строки просто нет.
 */
export function ActiveOrder(): ReactElement | null {
  const t = useT()
  const active = useOrders().data?.items.filter(isActiveOrder) ?? []
  // Заказ, который ждёт самого гостя, важнее свежего.
  const order = active.find(needsGuest) ?? active[0]

  return order === undefined ? null : (
    <Link className="active-order" to="/orders" data-urgent={needsGuest(order)}>
      <span className="active-order__icon" aria-hidden="true">
        🧾
      </span>
      <span className="active-order__text">
        <b>{t(statusLabel(order.status))}</b>
        <span>
          {order.venue} · {t('orders.number').replace('{n}', String(order.number))}
        </span>
      </span>
      <span className="menu__chevron" aria-hidden="true">
        ›
      </span>
    </Link>
  )
}
