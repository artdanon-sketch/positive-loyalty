import type { ReactElement } from 'react'
import { Trouble } from '../../../shared/errors/trouble'
import { useTrouble } from '../../../shared/errors/use-trouble'
import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import type { HistoryFilter } from '../../card/card-api'
import { OpRow } from '../../card/components/op-row'
import { useHistory } from '../../card/hooks'
import { byDay } from '../by-day'

export function HistoryChunk({
  offset,
  filter,
  last,
  onMore,
}: {
  offset: number
  filter: HistoryFilter
  last: boolean
  onMore: () => void
}): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const history = useHistory(offset, filter)
  const trouble = useTrouble(history)

  if (trouble !== null) {
    return (
      <Trouble
        error={trouble}
        onRetry={() => {
          void history.refetch()
        }}
      />
    )
  }
  if (history.data === undefined) {
    return (
      <p className="history__hint" role="status">
        {t('history.loading')}
      </p>
    )
  }
  if (offset === 0 && history.data.items.length === 0) {
    return <p className="history__hint">{t('history.emptyFilter')}</p>
  }

  return (
    <>
      {byDay(history.data.items, format.date).map(([day, entries]) => (
        <section className="ops__day" key={`${String(offset)}-${day}`} aria-label={day}>
          <h2 className="ops__date">{day}</h2>
          <ul className="ops__list">
            {entries.map((entry) => (
              <OpRow key={entry.id} entry={entry} />
            ))}
          </ul>
        </section>
      ))}
      {last && history.data.hasMore ? (
        <button className="row-button" type="button" onClick={onMore}>
          {t('history.more')}
        </button>
      ) : null}
    </>
  )
}
