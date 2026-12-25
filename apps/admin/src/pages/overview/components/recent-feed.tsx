import type { OverviewEvent } from '@positive/contracts'
import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { fill } from '../../../shared/format/fill'
import { formatMoney, formatSignedPoints, formatWhen } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { kindLabel } from '../../operations/kind-labels'

/** Больше на экране не читают, а главную прокручивать не должны: остальное в журнале. */
const SHOWN = 8

type FeedStatus = 'live' | 'reconnecting' | 'polling'

const STATUS: Readonly<Record<FeedStatus, TranslationKey>> = {
  live: 'overview.feed.live',
  reconnecting: 'overview.feed.reconnecting',
  polling: 'overview.feed.polling',
}

/**
 * «Прямо сейчас»: чеки, списания, подарки и вступления, новые сверху. Имя ведёт в карточку.
 *
 * `polling` — вся сеть: в строке названо заведение, а журнала «на всех» нет, поэтому
 * и ссылки на него тоже.
 */
export function RecentFeed({
  events,
  status,
}: {
  events: readonly OverviewEvent[]
  status: FeedStatus
}): ReactElement {
  const t = useT()
  const isNetwork = status === 'polling'

  return (
    <section aria-labelledby="feed-title">
      <header className="overview__head">
        <h2 className="overview__title" id="feed-title">
          {t('overview.feed.title')}
        </h2>
        <span className={status === 'reconnecting' ? 'live' : 'live live--on'}>
          {t(STATUS[status])}
        </span>
      </header>

      {events.length === 0 ? (
        <p className="now__empty">{t('overview.feed.empty')}</p>
      ) : (
        <ul className="now" aria-live="polite">
          {events.slice(0, SHOWN).map((event) => (
            <li className="now__item" key={event.id}>
              <time dateTime={event.at}>{formatWhen(event.at)}</time>
              <div className="now__text">
                <Link to={`/guests?guest=${event.guestId}`}>
                  {event.guestName ?? t('overview.feed.anonymous')}
                </Link>
                <p>
                  {isNetwork ? `${event.venue}. ` : null}
                  {describe(event, t)}
                </p>
              </div>
              {event.points === 0 ? null : (
                <span className={event.points < 0 ? 'now__points now__points--out' : 'now__points'}>
                  {formatSignedPoints(event.points)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {isNetwork || events.length === 0 ? null : (
        <Link className="overview__more" to="/operations">
          {t('overview.feed.all')}
        </Link>
      )}
    </section>
  )
}

/** «Чек 1 220 ฿», «Подарок за баллы: Медовик» — смысл записи, а не её тип. */
function describe(event: OverviewEvent, t: ReturnType<typeof useT>): string {
  if (event.kind === 'JOINED') {
    return t('overview.feed.joined')
  }

  if (event.kind === 'PURCHASE' && event.amount !== null) {
    return fill(t('overview.feed.receipt'), { amount: formatMoney(event.amount) })
  }

  const label = t(kindLabel(event.kind))

  return event.title ? `${label}: ${event.title}` : label
}
