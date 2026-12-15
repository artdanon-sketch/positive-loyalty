import { useState } from 'react'
import type { ReactElement } from 'react'
import type { GuestHistoryEntry, GuestHistoryGroup } from '@positive/contracts'
import { GUEST_HISTORY_PAGE } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n/dictionaries'
import { useFormat, useLocale, useT } from '../../shared/i18n/i18n-context'
import { ScreenHead } from '../../shared/navigation/screen-head'
import type { HistoryFilter } from '../card/card-api'
import { historyLabel, historyTone, signedPoints } from '../card/history-labels'
import { useHistory, useWallet } from '../card/hooks'
import { nameInitial, toneStyle, venueTone } from '../card/venue-tone'
import { byDay } from './by-day'

/**
 * «История операций» — все начисления и списания, по дням. docs/02, раздел 2.11.
 *
 * Как у UDS (владелец 16.12.2026): выбор заведения сверху, фильтр «Награды · Покупки ·
 * Сгорели», записи по дням. Фильтрует сервер (`group`), а не экран: иначе страница из
 * двадцати записей приходила бы пустой при «есть ещё».
 *
 * «Показать ещё» дописывает страницы вниз, а не листает: гость ищет «куда делись
 * баллы» прокруткой, и прыжок наверх на каждой странице сбивает.
 */
const GROUPS: readonly { value: GuestHistoryGroup | null; label: TranslationKey }[] = [
  { value: null, label: 'history.filter.all' },
  { value: 'REWARDS', label: 'history.filter.rewards' },
  { value: 'PURCHASES', label: 'history.filter.purchases' },
  { value: 'EXPIRED', label: 'history.filter.expired' },
]

export function Page(): ReactElement {
  const t = useT()
  const wallet = useWallet()
  const [tenantId, setTenantId] = useState('')
  const [group, setGroup] = useState<GuestHistoryGroup | null>(null)
  const [pages, setPages] = useState(1)
  const filter: HistoryFilter = {
    ...(tenantId === '' ? {} : { tenantId }),
    ...(group === null ? {} : { group }),
  }

  return (
    <main className="card screen">
      <ScreenHead title={t('history.title')} back />

      <label className="field">
        <span className="field__label">{t('history.filter.venue')}</span>
        <select
          className="field__input"
          value={tenantId}
          onChange={(event) => {
            setTenantId(event.target.value)
            setPages(1)
          }}
        >
          <option value="">{t('history.filter.allVenues')}</option>
          {(wallet.data?.memberships ?? []).map((m) => (
            <option key={m.tenantId} value={m.tenantId}>
              {m.brandName}
            </option>
          ))}
        </select>
      </label>

      <div className="chips" role="group" aria-label={t('history.filter.title')}>
        {GROUPS.map(({ value, label }) => (
          <button
            key={label}
            className={`chip${group === value ? ' chip--on' : ''}`}
            type="button"
            aria-pressed={group === value}
            onClick={() => {
              setGroup(value)
              setPages(1)
            }}
          >
            {t(label)}
          </button>
        ))}
      </div>

      <div className="ops">
        {Array.from({ length: pages }, (_, index) => (
          <HistoryChunk
            key={`${tenantId}-${group ?? ''}-${String(index)}`}
            offset={index * GUEST_HISTORY_PAGE}
            filter={filter}
            last={index === pages - 1}
            onMore={() => {
              setPages(pages + 1)
            }}
          />
        ))}
      </div>
    </main>
  )
}

function HistoryChunk({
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

  if (history.isPending) {
    return (
      <p className="history__hint" role="status">
        {t('history.loading')}
      </p>
    )
  }
  if (history.isError) {
    return (
      <p className="history__hint history__hint--error" role="alert">
        {history.error.message}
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

function OpRow({ entry }: { entry: GuestHistoryEntry }): ReactElement {
  const t = useT()
  const format = useFormat()
  const locale = useLocale()

  return (
    <li className="op">
      <span className="op__logo" style={toneStyle(venueTone(entry.tenantId))} aria-hidden="true">
        {nameInitial(entry.venue)}
      </span>
      <span className="op__main">
        <b className="op__venue">{entry.venue}</b>
        <span className="op__label">
          {historyLabel(entry, t)}
          {entry.basisAmount === null ? '' : ` · ${format.baht(entry.basisAmount)}`}
        </span>
      </span>
      <b className={`op__points history__points--${historyTone(entry)}`} data-numeric="">
        {signedPoints(entry.points, locale)}
      </b>
    </li>
  )
}
