import type { GuestWallet } from '@positive/contracts'
import type { ReactElement } from 'react'

import { formatBaht } from '../../../shared/format/baht'
import { useT } from '../../../shared/i18n/i18n-context'

interface PointsSummaryProps {
  wallet: GuestWallet
}

/**
 * Верхний блок «Ваши бонусы».
 *
 * НЕ СУММА, ЕСЛИ ЗАВЕДЕНИЙ НЕСКОЛЬКО (круг 1, В3). Баллы каждого заведения свои и
 * тратятся только там: крупное «335,65 ฿» при 132,65 в Kata и 203,00 в Phuket Ride
 * отправляло гостя спорить с кассиром, который честно видит 132,65. Поэтому при
 * двух и больше заведениях — строка на каждое; одно заведение — одна цифра, как была.
 */
export function PointsSummary({ wallet }: PointsSummaryProps): ReactElement {
  const t = useT()
  const { memberships } = wallet

  return (
    <section className="card__points" aria-live="polite">
      <span className="card__pointsLabel">{t('card.points.label')}</span>
      {memberships.length > 1 ? (
        <>
          <ul className="card__pointsVenues">
            {memberships.map((membership) => (
              <li className="card__pointsVenue" key={membership.tenantId}>
                <span className="card__pointsVenueName">{membership.brandName}</span>
                <b className="card__pointsVenueValue">{formatBaht(membership.points)}</b>
              </li>
            ))}
          </ul>
          <span className="card__pointsHint">{t('card.points.separate')}</span>
        </>
      ) : (
        <>
          <b className="card__pointsValue">{formatBaht(wallet.totalPoints)}</b>
          <span className="card__pointsHint">
            {memberships.length > 0
              ? `${t('card.points.venues')} ${memberships.length}`
              : t('card.points.none')}
          </span>
        </>
      )}
    </section>
  )
}
