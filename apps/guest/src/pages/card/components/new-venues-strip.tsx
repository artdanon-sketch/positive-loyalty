import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { venueRateText } from '../../venues/venue-filter'
import { useVenueDirectory } from '../hooks'
import { VenueLogo } from './venue-logo'

/**
 * «Новые заведения» — куда гость ещё не вступил (у UDS — «Новые компании» и «Все»).
 * Карточка ведёт в «Заведения»: там условия и кнопка «Вступить». Вступил везде —
 * блока нет.
 */
export function NewVenuesStrip(): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const directory = useVenueDirectory()
  const fresh = (directory.data?.items ?? []).filter((venue) => !venue.joined)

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
              <VenueLogo tenantId={venue.tenantId} name={venue.brandName} size="lg" />
              <span className="new-venue__text">
                <b className="new-venue__name">{venue.brandName}</b>
                {/* Без баллов и скидки (только карточка посещений) «0%» не обещаем. */}
                {venue.welcome === null && venue.earnRate === 0 ? null : (
                  <span className="new-venue__offer">
                    {venue.welcome === null
                      ? venueRateText(venue, t, format.percent)
                      : t('home.welcome').replace(
                          '{amount}',
                          format.bahtShort(venue.welcome.amount),
                        )}
                  </span>
                )}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
