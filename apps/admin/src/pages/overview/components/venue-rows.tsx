import type { OverviewVenue } from '@positive/contracts'
import { useMutation } from '@tanstack/react-query'
import type { ReactElement } from 'react'

import { useAuth } from '../../../shared/auth/auth-context'
import { fill } from '../../../shared/format/fill'
import { formatMoney, formatPoints } from '../../../shared/format/format'
import { useT, useTPlural } from '../../../shared/i18n'
import { setNetworkView } from '../../../shared/network/use-network'
import { VenueMark } from '../../../shared/ui/venue-pick'

/** Где сколько. Нажатие открывает это заведение отдельно. */
export function VenueRows({ venues }: { venues: readonly OverviewVenue[] }): ReactElement {
  const t = useT()
  const tp = useTPlural()
  const { session, switchVenue } = useAuth()
  const open = useMutation({
    mutationFn: async (tenantId: string) => {
      if (tenantId === session?.subject.tenantId) {
        setNetworkView('one')
        return
      }
      await switchVenue(tenantId)
    },
  })

  return (
    <section aria-labelledby="venue-rows-title">
      <h2 className="overview__title" id="venue-rows-title">
        {t('overview.venues.title')}
      </h2>
      <ul className="venue-rows">
        {venues.map(({ tenantId, brandName, totals }) => (
          <li key={tenantId}>
            <button
              className="venue-rows__item"
              type="button"
              disabled={open.isPending}
              onClick={() => {
                open.mutate(tenantId)
              }}
            >
              <VenueMark name={brandName} soft />
              <span className="pick__text">
                <b>{brandName}</b>
                <span>{fill(tp('overview.guests', totals.guests), { n: totals.guests })}</span>
              </span>
              <span className="venue-rows__sum">
                <b>{formatMoney(totals.purchases)}</b>
                <span>
                  {fill(t('overview.venues.points'), { n: formatPoints(totals.pointsEarned) })}
                </span>
              </span>
              <Chevron />
            </button>
          </li>
        ))}
      </ul>
      {open.isError ? (
        <p className="venue__error" role="alert">
          {t('venues.error')}
        </p>
      ) : null}
    </section>
  )
}

export function Chevron(): ReactElement {
  return (
    <svg className="chevron" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path d="m9 6 6 6-6 6" />
    </svg>
  )
}
