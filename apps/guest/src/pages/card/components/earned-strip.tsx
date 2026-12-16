import type { ReactElement } from 'react'
import type { GuestHistoryEntry, GuestHistoryKind } from '@positive/contracts'
import { Link } from 'react-router-dom'

import { useFormat, useLocale, useT } from '../../../shared/i18n/i18n-context'
import { historyLabel, signedPoints } from '../history-labels'
import { useHistory } from '../hooks'
import { VenueLogo } from './venue-logo'

/**
 * «Начислили» — последние начисления лентой карточек (у UDS — «Начислили бонусы»).
 * Берём первую страницу истории и оставляем заработанное (EARNED_KINDS): гость открывает приложение после
 * покупки и хочет увидеть «+N», не листая историю. Пусто — блока нет.
 *
 * Лента делит запрос с экраном «История» (тот же ключ кэша без фильтра).
 */
const SHOWN = 6

/**
 * Что считается «начислили»: покупка и подарки баллами. Не плюсы вообще: «баллы
 * вернулись» после сорванной оплаты и отмены списаний — не заработок (ревью, находка 5).
 * Старый API без `kind` — только начисления с покупки.
 */
const EARNED_KINDS: ReadonlySet<GuestHistoryKind> = new Set([
  'PURCHASE',
  'WELCOME',
  'REFERRAL_FRIEND',
  'REFERRAL_SHARE',
  'BIRTHDAY',
  'BROADCAST_GIFT',
  'GIFT',
])

const isEarned = (entry: GuestHistoryEntry): boolean =>
  entry.points > 0 &&
  (entry.kind === undefined ? entry.type === 'EARN' : EARNED_KINDS.has(entry.kind))

export function EarnedStrip(): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const locale = useLocale()
  const history = useHistory(0)
  const earned = (history.data?.items ?? []).filter(isEarned).slice(0, SHOWN)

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
          <li key={entry.id}>
            <Link className="earned" to="/history">
              <span className="earned__venue">
                <VenueLogo tenantId={entry.tenantId} name={entry.venue} size="sm" />
                <b>{entry.venue}</b>
              </span>
              <span className="earned__label">{historyLabel(entry, t)}</span>
              <span className="earned__date">{format.date(entry.at)}</span>
              <b className="earned__points" data-numeric="">
                {signedPoints(entry.points, locale)}
              </b>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
