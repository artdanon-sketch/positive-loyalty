import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n'
import type { GuestFilters } from '../filters'
import { useSegmentTotals } from '../hooks'
import { activeSegment, GUEST_SEGMENTS } from '../segments'

/** Срезы над списком. Число появляется, когда пришло: пока его нет, рядом пусто, а не ноль. */
export function GuestSegments({
  filters,
  onChange,
}: {
  filters: GuestFilters
  onChange: (next: GuestFilters) => void
}): ReactElement {
  const t = useT()
  const totals = useSegmentTotals()
  const active = activeSegment(filters)

  return (
    <div className="segments" role="group" aria-label={t('guests.segment.label')}>
      {GUEST_SEGMENTS.map((segment, index) => (
        <button
          key={segment.id}
          className={active === segment.id ? 'segments__item segments__item--on' : 'segments__item'}
          type="button"
          aria-pressed={active === segment.id}
          onClick={() => {
            onChange({
              ...segment.filters,
              ...(filters.sort === undefined ? {} : { sort: filters.sort }),
            })
          }}
        >
          {t(segment.label)}
          {totals[index] === undefined ? null : (
            <span className="segments__total">{totals[index]}</span>
          )}
        </button>
      ))}
    </div>
  )
}
