import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { useVenueDirectory } from '../hooks'
import { nameInitial, toneStyle, venueTone } from '../venue-tone'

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
              <span
                className="new-venue__logo"
                style={toneStyle(venueTone(venue.tenantId))}
                aria-hidden="true"
              >
                {nameInitial(venue.brandName)}
              </span>
              <span className="new-venue__text">
                <b className="new-venue__name">{venue.brandName}</b>
                <span className="new-venue__offer">
                  {venue.welcome === null
                    ? t(
                        venue.mode === 'DISCOUNT' ? 'venues.rate.discount' : 'venues.rate.cashback',
                      ).replace('{rate}', format.percent(venue.earnRate))
                    : t('home.welcome').replace('{amount}', format.bahtShort(venue.welcome.amount))}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
