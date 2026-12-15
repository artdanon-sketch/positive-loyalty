import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useFormat, useLocale, useT } from '../../../shared/i18n/i18n-context'
import { historyLabel, signedPoints } from '../history-labels'
import { useHistory } from '../hooks'
import { nameInitial, toneStyle, venueTone } from '../venue-tone'

/**
 * «Начислили» — последние начисления лентой карточек (у UDS — «Начислили бонусы»).
 * Берём первую страницу истории и оставляем плюсы: гость открывает приложение после
 * покупки и хочет увидеть «+N», не листая историю. Пусто — блока нет.
 *
 * Лента делит запрос с экраном «История» (тот же ключ кэша без фильтра).
 */
const SHOWN = 6

export function EarnedStrip(): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const locale = useLocale()
  const history = useHistory(0)
  const earned = (history.data?.items ?? []).filter((entry) => entry.points > 0).slice(0, SHOWN)

  if (earned.length === 0) {
    return null
  }

  return (
    <section className="strip" aria-labelledby="earned-title">
      <div className="strip__head">
        <h2 className="card__sectionTitle" id="earned-title">
          {t('home.earned')}
        </h2>
        <Link className="strip__all" to="/history">
          {t('home.all')}
        </Link>
      </div>
      <ul className="strip__row">
        {earned.map((entry) => (
          <li className="earned" key={entry.id}>
            <span className="earned__venue">
              <span
                className="op__logo op__logo--sm"
                style={toneStyle(venueTone(entry.tenantId))}
                aria-hidden="true"
              >
                {nameInitial(entry.venue)}
              </span>
              <b>{entry.venue}</b>
            </span>
            <span className="earned__label">{historyLabel(entry, t)}</span>
            <span className="earned__date">{format.date(entry.at)}</span>
            <b className="earned__points" data-numeric="">
              {signedPoints(entry.points, locale)}
            </b>
          </li>
        ))}
      </ul>
    </section>
  )
}
