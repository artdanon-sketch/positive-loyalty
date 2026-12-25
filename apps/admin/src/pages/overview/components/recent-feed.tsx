import type { AdminLedgerEntry } from '@positive/contracts'
import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { fill } from '../../../shared/format/fill'
import { formatMoney, formatPoints, formatWhen } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import { KIND_LABELS } from '../../operations/kind-labels'
import { useRecentLedger } from '../hooks'

/**
 * «Прямо сейчас»: последние движения баллов с именами — как в макете «День».
 *
 * Это тот же журнал, что на экране «Отчёты → Журнал», только его верх. Поток
 * начислений говорит, КОГДА перечитать список, а сами строки — из журнала: там есть
 * списания, подарки и гость, в карточку которого ведёт строка.
 */
export function RecentFeed({ isConnected }: { isConnected: boolean }): ReactElement {
  const t = useT()
  const recent = useRecentLedger()
  const items = recent.data?.items ?? []

  return (
    <section className="overview__part" aria-labelledby="feed-title">
      <header className="overview__head">
        <h2 className="overview__title" id="feed-title">
          {t('overview.feed.title')}
        </h2>
        <span className={isConnected ? 'live live--on' : 'live'}>
          {isConnected ? t('overview.feed.live') : t('overview.feed.reconnecting')}
        </span>
      </header>

      {recent.isPending ? (
        <div className="now" role="status" aria-label={t('common.loading')}>
          {[0, 1, 2, 3].map((line) => (
            <span className="skeleton now__skeleton" key={line} aria-hidden="true" />
          ))}
        </div>
      ) : recent.isError ? (
        <p className="now__empty" role="alert">
          {t('overview.feed.error')}{' '}
          <button
            className="link-button"
            type="button"
            onClick={() => {
              void recent.refetch()
            }}
          >
            {t('common.retry')}
          </button>
        </p>
      ) : items.length === 0 ? (
        <p className="now__empty">{t('overview.feed.empty')}</p>
      ) : (
        <>
          <ul className="now" aria-live="polite">
            {items.map((entry) => (
              <li className="now__item" key={entry.id}>
                <time dateTime={entry.createdAt}>{formatWhen(entry.createdAt)}</time>
                <div className="now__text">
                  <Link to={`/guests?guest=${entry.guestId}`}>
                    {entry.guestName ?? t('overview.feed.anonymous')}
                  </Link>
                  <p>{describe(entry, t)}</p>
                </div>
                <span className={entry.amount < 0 ? 'now__points now__points--out' : 'now__points'}>
                  {entry.amount > 0 ? '+' : entry.amount < 0 ? '−' : ''}
                  {formatPoints(Math.abs(entry.amount))}
                </span>
              </li>
            ))}
          </ul>
          <Link className="overview__more" to="/operations">
            {t('overview.feed.all')}
          </Link>
        </>
      )}
    </section>
  )
}

/** «Чек 1 220 ฿», «Подарок за баллы: Медовик» — смысл записи, а не её тип. */
function describe(entry: AdminLedgerEntry, t: ReturnType<typeof useT>): string {
  if (entry.kind === 'PURCHASE' && entry.basisAmount !== null) {
    return fill(t('overview.feed.receipt'), { amount: formatMoney(entry.basisAmount) })
  }

  const label = t(KIND_LABELS[entry.kind ?? 'OTHER'])

  return entry.note ? `${label}: ${entry.note}` : label
}
