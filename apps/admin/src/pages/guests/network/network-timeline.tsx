import type { NetworkGuestCard, NetworkTimelineItem } from '@positive/contracts'
import { useState } from 'react'
import type { ReactElement } from 'react'

import { fill } from '../../../shared/format/fill'
import { formatDateTime, formatMoney, formatSignedPoints } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import { kindLabel } from '../../operations/kind-labels'
import { OrderItems } from '../components/order-items'
import { VenueFilter } from './network-guests'

/** История гостя по всем заведениям: что, где, когда. Состав — только у заказов с сайта. */
export function NetworkTimeline({ card }: { card: NetworkGuestCard }): ReactElement {
  const t = useT()
  const [venue, setVenue] = useState<string | null>(null)
  const names = new Map(card.venues.map((item) => [item.tenantId, item.brandName]))
  const items = card.timeline.filter((item) => venue === null || item.tenantId === venue)

  return (
    <section aria-labelledby="guest-timeline-title">
      <h3 className="guest-card__section" id="guest-timeline-title">
        {t('guestCard.timeline.title')}
      </h3>

      {card.venues.length < 2 ? null : (
        <VenueFilter
          options={[
            { id: null, label: t('networkGuest.everywhere') },
            ...card.venues.map((item) => ({ id: item.tenantId, label: item.brandName })),
          ]}
          value={venue}
          onChange={setVenue}
        />
      )}

      {items.length === 0 ? (
        <p className="state__hint">{t('guestCard.timeline.empty')}</p>
      ) : (
        <ol className="history">
          {items.map((item) => (
            <li
              className={item.reversed ? 'history__item history__item--off' : 'history__item'}
              key={item.id}
            >
              <div>
                <p className="history__what">
                  {describe(item, t)}
                  {item.reversed ? (
                    <span className="chip chip--bad">{t('guestCard.op.reversed')}</span>
                  ) : null}
                </p>
                <p className="history__where">
                  {names.get(item.tenantId)}, {formatDateTime(item.at)}
                </p>
                <OrderItems items={item.items} />
              </div>
              {item.points === 0 ? null : (
                <span className={item.points < 0 ? 'now__points now__points--out' : 'now__points'}>
                  {formatSignedPoints(item.points)}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}

      {card.timelineTruncated ? <p className="field__hint">{t('networkGuest.truncated')}</p> : null}
    </section>
  )
}

function describe(item: NetworkTimelineItem, t: ReturnType<typeof useT>): string {
  if (item.kind === 'ORDER') {
    return fill(t('networkGuest.order'), {
      number: item.orderNumber ?? '',
      amount: formatMoney(item.amount ?? 0),
    })
  }

  if (item.kind === 'PURCHASE' && item.amount !== null) {
    return fill(t('overview.feed.receipt'), { amount: formatMoney(item.amount) })
  }

  const label = item.kind === 'COUPON' ? t('guestCard.gift') : t(kindLabel(item.kind))

  return item.title === null ? label : `${label}: ${item.title}`
}
