import { useState } from 'react'
import type { ReactElement } from 'react'
import { GUEST_ORDERS_PAGE } from '@positive/contracts'

import { EmptyState } from '../../shared/empty-state'
import { useT } from '../../shared/i18n/i18n-context'
import { Trouble } from '../../shared/errors/trouble'
import { useTrouble } from '../../shared/errors/use-trouble'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { useOrders } from '../card/hooks'
import { OrderCard } from './components/order-card'

/**
 * «Мои заказы» — заказы с сайтов всех заведений гостя: статус, оплата, состав.
 * docs/02, раздел 5.6.12.
 *
 * Владелец 15.12.2026: «видеть последние заказы там же … статусы заказа и оплаты
 * должны быть в истории». Оплата и чат — на сайте: кнопка открывает его сразу на
 * нужном заказе. Второго чата у заведения не появляется.
 */
export function Page(): ReactElement {
  const t = useT()
  const [pages, setPages] = useState(1)

  return (
    <main className="card screen">
      <ScreenHead title={t('orders.title')} back />
      {Array.from({ length: pages }, (_, index) => (
        <OrdersChunk
          key={index}
          offset={index * GUEST_ORDERS_PAGE}
          last={index === pages - 1}
          onMore={() => {
            setPages(pages + 1)
          }}
        />
      ))}
    </main>
  )
}

function OrdersChunk({
  offset,
  last,
  onMore,
}: {
  offset: number
  last: boolean
  onMore: () => void
}): ReactElement {
  const t = useT()
  const orders = useOrders(offset)
  const trouble = useTrouble(orders)

  // Список уже на экране, а очередной опрос не удался — показываем, что есть.
  if (trouble !== null) {
    return (
      <Trouble
        error={trouble}
        onRetry={() => {
          void orders.refetch()
        }}
      />
    )
  }
  if (orders.data === undefined) {
    return (
      <p className="history__hint" role="status">
        {t('orders.loading')}
      </p>
    )
  }
  if (offset === 0 && orders.data.items.length === 0) {
    return (
      <EmptyState
        title={t('orders.empty.title')}
        text={t('orders.empty.text')}
        action={{ to: '/venues', label: t('orders.empty.action') }}
      />
    )
  }

  return (
    <>
      <ul className="orders">
        {orders.data.items.map((order) => (
          <OrderCard key={order.id} order={order} />
        ))}
      </ul>
      {last && orders.data.hasMore ? (
        <button className="row-button" type="button" onClick={onMore}>
          {t('orders.more')}
        </button>
      ) : null}
    </>
  )
}
