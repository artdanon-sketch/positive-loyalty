import type { GuestDish } from '@positive/contracts'
import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n'

type Item = Pick<GuestDish, 'name' | 'qty'> & Partial<GuestDish>

const lineOf = ({ name, qty, options = [], from = null }: Item): string => {
  const about = [...options, ...(from === null ? [] : [from])]
  const dish = about.length === 0 ? name : `${name} (${about.join(', ')})`
  return qty === 1 ? dish : `${dish} × ${String(qty)}`
}

/** «Борщ (без лука) × 2, Морс» — что в заказе или чеке; общее на всех — отдельно. */
export function OrderItems({ items }: { items: readonly Item[] }): ReactElement | null {
  const t = useT()
  const own = items.filter((item) => item.shared !== true)
  const shared = items.filter((item) => item.shared === true)

  return items.length === 0 ? null : (
    <p className="history__items">
      {own.map(lineOf).join(', ')}
      {shared.length === 0 ? null : (
        <span className="history__shared">
          {t('networkGuest.sharedDishes')}: {shared.map(lineOf).join(', ')}
        </span>
      )}
    </p>
  )
}
