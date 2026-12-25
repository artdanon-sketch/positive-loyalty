import type { NetworkGuestRow } from '@positive/contracts'
import { useState } from 'react'
import type { ReactElement } from 'react'

import { Face } from '../../../shared/face'
import { formatPoints, formatWhen } from '../../../shared/format/format'
import { useDebouncedValue } from '../../../shared/hooks/use-debounced-value'
import { useT } from '../../../shared/i18n'
import { Pager } from '../components/pager'
import { QueryState } from '../components/query-state'
import { SearchBox } from '../components/search-box'
import { GUESTS_PAGE_SIZE } from '../hooks'
import { dropGuest, useOpenGuest } from '../use-open-guest'
import { useNetworkGuests } from './hooks'
import { NetworkGuest } from './network-guest'

const SEARCH_DELAY_MS = 250

/**
 * Гости всех заведений одним списком. Поиск и заведение — в адресе, как и у списка
 * одного заведения (venue-guests.tsx). Срезы, выгрузка и дни рождения — там же:
 * они считаются по правилам одного заведения.
 */
export function NetworkGuests(): ReactElement {
  const t = useT()
  const { params, isNarrow, openGuestId, showsCardOnly, updateParams, openCard, closeCard } =
    useOpenGuest()
  const q = params.get('q') ?? ''
  const venue = params.get('venue')
  const search = useDebouncedValue(q.trim(), SEARCH_DELAY_MS)

  // Новый поиск или заведение — снова первая страница.
  const pageKey = JSON.stringify([search, venue])
  const [paging, setPaging] = useState({ key: pageKey, offset: 0 })
  const offset = paging.key === pageKey ? paging.offset : 0
  const query = useNetworkGuests(offset, search, venue)

  const setParam = (key: 'q' | 'venue', value: string | null): void => {
    updateParams((next) => {
      dropGuest(next)
      if (value === null || value === '') {
        next.delete(key)
      } else {
        next.set(key, value)
      }
    })
  }

  if (showsCardOnly) {
    return (
      <section className="page">
        <h1 className="visually-hidden">{t('guests.title')}</h1>
        <NetworkGuest key={openGuestId} guestId={openGuestId ?? ''} onBack={closeCard} />
      </section>
    )
  }

  const { data } = query
  const selectedId = isNarrow ? null : (openGuestId ?? data?.items[0]?.guestId ?? null)

  // Коснулись открывшейся самой карточки — гость закрепляется, как в venue-guests.tsx.
  const pinCard = (): void => {
    if (openGuestId === null && selectedId !== null) {
      updateParams((next) => {
        next.set('guest', selectedId)
      })
    }
  }

  return (
    <section className="page guests">
      <header className="page__head">
        <h1 className="page__title">{t('guests.title')}</h1>
        <p className="page__subtitle">{t('guests.network.subtitle')}</p>
      </header>

      <div className={selectedId === null ? 'guests__split guests__split--one' : 'guests__split'}>
        <div className="guests__list">
          <SearchBox
            value={q}
            onChange={(value) => {
              setParam('q', value)
            }}
          />

          {data === undefined ? null : (
            <VenueFilter
              options={[
                { id: null, label: t('guests.segment.all'), count: data.all },
                ...data.venues.map((item) => ({
                  id: item.tenantId,
                  label: item.brandName,
                  count: item.guests,
                })),
              ]}
              value={venue}
              onChange={(next) => {
                setParam('venue', next)
              }}
            />
          )}

          {data === undefined ? (
            <QueryState query={query} />
          ) : data.items.length === 0 ? (
            <div className="state" role="status">
              <p className="state__title">
                {t(search === '' ? 'guests.empty.title' : 'guests.search.nothing')}
              </p>
              <p className="state__hint">
                {t(search === '' ? 'guests.empty.hint' : 'guests.search.nothingHint')}
              </p>
            </div>
          ) : (
            <>
              <ul className="guest-list">
                {data.items.map((row) => (
                  <GuestRow
                    key={row.guestId}
                    row={row}
                    isOpen={row.guestId === selectedId}
                    onOpen={openCard}
                  />
                ))}
              </ul>
              <Pager
                offset={offset}
                size={GUESTS_PAGE_SIZE}
                shown={data.items.length}
                total={data.total}
                onOffset={(next) => {
                  setPaging({ key: pageKey, offset: next })
                }}
              />
            </>
          )}
        </div>

        {selectedId === null ? null : (
          <NetworkGuest key={selectedId} guestId={selectedId} onBack={null} onTouch={pinCard} />
        )}
      </div>
    </section>
  )
}

/** Полоска заведений: над списком и над историей гостя. */
export function VenueFilter({
  options,
  value,
  onChange,
}: {
  options: ReadonlyArray<{ id: string | null; label: string; count?: number }>
  value: string | null
  onChange: (next: string | null) => void
}): ReactElement {
  const t = useT()

  return (
    <div className="segments" role="group" aria-label={t('venues.label')}>
      {options.map(({ id, label, count }) => (
        <button
          key={id ?? 'all'}
          className={id === value ? 'segments__item segments__item--on' : 'segments__item'}
          type="button"
          aria-pressed={id === value}
          onClick={() => {
            onChange(id)
          }}
        >
          {label}
          {count === undefined ? null : <span className="segments__total">{count}</span>}
        </button>
      ))}
    </div>
  )
}

function GuestRow({
  row,
  isOpen,
  onOpen,
}: {
  row: NetworkGuestRow
  isOpen: boolean
  onOpen: (guestId: string) => void
}): ReactElement {
  const t = useT()

  return (
    <li>
      <button
        className={isOpen ? 'guest-list__row guest-list__row--on' : 'guest-list__row'}
        type="button"
        aria-current={isOpen ? 'true' : undefined}
        onClick={() => {
          onOpen(row.guestId)
        }}
      >
        <Face id={row.guestId} name={row.displayName} />
        <span className="guest-list__who">
          {/* Без имени человека узнают по телефону. */}
          <b>{row.displayName ?? row.phone ?? t('guests.noName')}</b>
          <span>{row.venues.map((venue) => venue.brandName).join(', ')}</span>
        </span>
        <span className="guest-list__sum">
          <b>
            {formatPoints(row.points)}
            <span className="visually-hidden"> {t('guests.col.points')}</span>
          </b>
          <span>
            {row.lastVisitAt === null ? t('guests.noVisits') : formatWhen(row.lastVisitAt)}
          </span>
        </span>
      </button>
    </li>
  )
}
