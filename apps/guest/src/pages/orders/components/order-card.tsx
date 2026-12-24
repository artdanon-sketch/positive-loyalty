import type { ReactElement } from 'react'
import type { GuestOrderView } from '@positive/contracts'

import { useFormat, useLocale, useT } from '../../../shared/i18n/i18n-context'
import { localName } from '../../../shared/i18n/local-name'
import { useOrderSite } from '../../../shared/order/order-site'
import {
  actionLabel,
  isActiveOrder,
  needsGuest,
  ORDER_STEPS,
  orderStep,
  statusLabel,
} from '../order-status'

/** Сколько блюд перечисляем на карточке: остальное — на сайте, по кнопке. */
const ITEMS_SHOWN = 3

/**
 * Заказ: что с ним, оплачен ли, что внутри — и кнопка на сайт, где оплата и чат.
 *
 * Кнопка ведёт на сайт сразу на этом заказе (билет и номер). Сайта у заведения больше
 * нет — карточка остаётся историей без кнопки.
 */
export function OrderCard({ order }: { order: GuestOrderView }): ReactElement {
  const t = useT()
  const format = useFormat()
  const locale = useLocale()
  const active = isActiveOrder(order)
  const more = order.items.length - ITEMS_SHOWN

  return (
    <li className="order" data-active={active}>
      <div className="order__head">
        <b className="order__venue">{order.venue}</b>
        <span className="order__date" data-numeric="">
          {format.dateTime(order.placedAt)}
        </span>
      </div>
      <p className="order__number" data-numeric="">
        {t('orders.number').replace('{n}', String(order.number))}
      </p>

      <p className="order__status" data-status={order.status}>
        {t(statusLabel(order.status))}
        {order.status === 'COOKING' && order.prepMinutes !== null
          ? ` · ${t('orders.minutes').replace('{n}', String(order.prepMinutes))}`
          : ''}
      </p>
      {active ? (
        <span className="order__steps" aria-hidden="true">
          {Array.from({ length: ORDER_STEPS }, (_, index) => (
            <span key={index} data-done={index < orderStep(order.status)} />
          ))}
        </span>
      ) : null}
      {order.needsReply ? <p className="order__ask">{t('orders.needsReply')}</p> : null}
      {active && order.dueAt !== null ? (
        <p className="order__due">
          {t('orders.due').replace('{time}', format.dateTime(order.dueAt))}
        </p>
      ) : null}

      {order.items.length === 0 ? null : (
        <p className="order__items">
          {order.items
            .slice(0, ITEMS_SHOWN)
            .map((item) => `${localName(item.name, locale)} × ${String(item.qty)}`)
            .join(', ')}
          {more > 0 ? ` ${t('orders.itemsMore').replace('{n}', String(more))}` : ''}
        </p>
      )}

      <div className="order__foot">
        <b className="order__total" data-numeric="">
          {format.bahtShort(order.total)}
        </b>
        {order.status === 'CANCELLED' && !order.paid ? null : (
          <span className="order__paid" data-paid={order.paid}>
            {t(order.paid ? 'orders.paid' : 'orders.unpaid')}
          </span>
        )}
      </div>

      {order.orderUrl === null ? null : <OpenOrder order={order} url={order.orderUrl} />}
    </li>
  )
}

function OpenOrder({ order, url }: { order: GuestOrderView; url: string }): ReactElement {
  const t = useT()
  const { open, pending } = useOrderSite({
    url,
    name: order.venue,
    venueId: order.tenantId,
    orderNumber: order.number,
  })

  return (
    <button
      className="order__open"
      type="button"
      data-urgent={needsGuest(order)}
      aria-busy={pending}
      onClick={open}
    >
      {t(actionLabel(order))}
    </button>
  )
}
