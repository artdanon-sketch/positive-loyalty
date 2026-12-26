import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'
import type { ListedVenue } from '@positive/contracts'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { venueRateText } from '../../venues/venue-filter'
import { useVenueList } from '../hooks'
import { visitsRule } from '../../../shared/venue/visits'
import { VenueLogo } from './venue-logo'

/**
 * «Новые заведения» — куда гость ещё не вступил (у UDS — «Новые компании» и «Все»).
 * Карточка ведёт в «Заведения»: там условия и кнопка «Вступить». Вступил везде —
 * блока нет.
 */
export function NewVenuesStrip(): ReactElement | null {
  const t = useT()
  const list = useVenueList()
  const fresh = (list.data?.items ?? []).filter((venue) => venue.points === null)

  if (fresh.length === 0) {
    return null
  }

  return (
    <section className="strip" aria-labelledby="new-venues-title">
      <div className="strip__head">
        <h2 className="card__sectionTitle" id="new-venues-title">
          {t('home.newVenues')}
        </h2>
        <Link className="strip__all" to="/venues">
          {t('home.all')}
        </Link>
      </div>
      <ul className="strip__row">
        {fresh.map((venue) => (
          <li key={venue.tenantId}>
            <Link className="new-venue" to="/venues">
              <VenueLogo
                brand={venue.brand}
                name={venue.brandName}
                size="lg"
                tenantId={venue.tenantId}
              />
              <span className="new-venue__text">
                <b className="new-venue__name">{venue.brandName}</b>
                <Offer venue={venue} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Одна строка выгоды: подарок за вступление, ставка или карточка посещений. Нет — строки нет. */
function Offer({ venue }: { venue: ListedVenue }): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const text =
    venue.welcome !== null
      ? t('home.welcome').replace('{amount}', format.bahtShort(venue.welcome.amount))
      : venue.earnRate > 0
        ? venueRateText(venue, t, format.percent)
        : visitsRule(venue.visits, t)

  return text === null ? null : <span className="new-venue__offer">{text}</span>
}
