import type { ReactElement } from 'react'

/** «Борщ × 2, морс × 2» — состав заказа с сайта. */
export function OrderItems({
  items,
}: {
  items: ReadonlyArray<{ readonly name: string; readonly qty: number }>
}): ReactElement | null {
  return items.length === 0 ? null : (
    <p className="history__items">
      {items.map(({ name, qty }) => `${name} × ${String(qty)}`).join(', ')}
    </p>
  )
}
