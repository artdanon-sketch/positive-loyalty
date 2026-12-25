import type { AdminGuestOrder } from '@positive/contracts'
import type { ReactElement } from 'react'

import { fill } from '../../../shared/format/fill'
import { formatDateTime, formatMoney } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import { OrderItems } from './order-items'

const SHOWN = 5

/** Заказы гостя с сайта — единственное место, где известно, что он брал. */
export function GuestOrders({
  orders,
}: {
  orders: readonly AdminGuestOrder[]
}): ReactElement | null {
  const t = useT()

  return orders.length === 0 ? null : (
    <section aria-labelledby="guest-orders-title">
      <h3 className="guest-card__section" id="guest-orders-title">
        {t('guestCard.orders')}
      </h3>
      <ol className="history">
        {orders.slice(0, SHOWN).map((order) => (
          <li className="history__item" key={order.id}>
            <div>
              <p className="history__what">
                {fill(t('networkGuest.order'), {
                  number: order.number,
                  amount: formatMoney(order.total),
                })}
              </p>
              <p className="history__where">{formatDateTime(order.at)}</p>
              <OrderItems items={order.items} />
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
