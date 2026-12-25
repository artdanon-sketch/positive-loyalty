import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

import { useAuth } from '../../shared/auth/auth-context'
import { useDebouncedValue } from '../../shared/hooks/use-debounced-value'
import { useNarrow } from '../../shared/hooks/use-narrow'
import { useT } from '../../shared/i18n'
import { useTags } from '../../shared/tags/hooks'
import { GuestBirthdays } from './components/guest-birthdays'
import { GuestCard } from './components/guest-card'
import { GuestExport } from './components/guest-export'
import { GuestFiltersBar } from './components/guest-filters'
import { GuestList } from './components/guest-list'
import { GuestSegments } from './components/guest-segments'
import { SearchBox } from './components/search-box'
import { filterParams, filtersFromParams, hasFilters, writeFilters } from './filters'
import type { GuestFilters } from './filters'
import { GUESTS_PAGE_SIZE, useGuestsPage, useTierOptions } from './hooks'
import { countFilters } from './segments'

/**
 * Экран «Гости»: кто участвует в программе, поиск, фильтры и карточка гостя.
 * docs/03, раздел 3 · docs/10, раздел 5.2 · docs/11, У4.
 *
 * ЗАПРОС, ФИЛЬТРЫ И ОТКРЫТАЯ КАРТОЧКА ЖИВУТ В АДРЕСЕ СТРАНИЦЫ
 * (`?q=4821&mode=RESIDENT&guest=…`). Так поиск из шапки попадает сюда уже
 * набранным, ссылку «спящие резиденты» можно переслать управляющему,
 * а перезагрузка не теряет, на ком остановились.
 *
 * Телефон приходит с сервера уже в том виде, который положен роли:
 * менеджеру — маска, владельцу — целиком. Клиент его только показывает.
 *
 * СЛЕВА СПИСОК, СПРАВА СРАЗУ ОТКРЫТАЯ КАРТОЧКА — первого гостя, пока не выбрали
 * другого; в адрес он не пишется. На телефоне экран один: список или карточка,
 * и системная кнопка «назад» возвращает к списку на то же место.
 *
 * Фильтр по статусу и выгрузка — у владельца: лестница статусов в настройках
 * программы, а выгрузка базы — его право (docs/05).
 */

const SEARCH_DELAY_MS = 250

export function GuestsPage(): ReactElement {
  const t = useT()
  const isOwner = useAuth().session?.subject.role === 'OWNER'
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const isNarrow = useNarrow()
  const listScroll = useRef(0)
  const q = params.get('q') ?? ''
  const openGuestId = params.get('guest')
  const filters = filtersFromParams(params)
  const search = useDebouncedValue(q.trim(), SEARCH_DELAY_MS)
  const tierOptions = useTierOptions(isOwner)
  const tagOptions = useTags()

  // Страница помнит, к какому запросу относится: новый поиск или фильтр
  // начинается с первой страницы, а не с той, на которой листали прошлый.
  const pageKey = JSON.stringify([search, filterParams(filters)])
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [paging, setPaging] = useState({ key: pageKey, offset: 0 })
  const offset = paging.key === pageKey ? paging.offset : 0
  const query = useGuestsPage(offset, search, filters)
  const narrowed = search !== '' || hasFilters(filters)

  const setOffset = (next: number): void => {
    setPaging({ key: pageKey, offset: next })
  }

  const updateParams = (change: (next: URLSearchParams) => void): void => {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        change(next)
        return next
      },
      { replace: true },
    )
  }

  // Новый поиск или срез — и открытая карточка уходит: иначе слева один найденный
  // гость, а справа форма баллов прежнего.
  const setQuery = (value: string): void => {
    updateParams((next) => {
      next.delete('guest')
      if (value === '') {
        next.delete('q')
      } else {
        next.set('q', value)
      }
    })
  }

  const setFilters = (value: GuestFilters): void => {
    updateParams((next) => {
      next.delete('guest')
      writeFilters(next, value)
    })
  }

  const openCard = (guestId: string): void => {
    if (isNarrow) {
      // Новая запись в истории: «назад» на телефоне закрывает карточку, а не раздел.
      listScroll.current = window.scrollY
      const next = new URLSearchParams(params)
      next.set('guest', guestId)
      setParams(next, { state: { fromList: true } })
      return
    }

    updateParams((next) => {
      next.set('guest', guestId)
    })
  }

  const closeCard = (): void => {
    if ((location.state as { fromList?: boolean } | null)?.fromList === true) {
      void navigate(-1)
      return
    }

    // Пришли по ссылке прямо в карточку — «назад» увело бы из раздела.
    updateParams((next) => {
      next.delete('guest')
    })
  }

  const showsCardOnly = isNarrow && openGuestId !== null

  useLayoutEffect(() => {
    if (isNarrow) {
      window.scrollTo(0, showsCardOnly ? 0 : listScroll.current)
    }
  }, [isNarrow, showsCardOnly])

  if (showsCardOnly) {
    return (
      <section className="page">
        <h1 className="visually-hidden">{t('guests.title')}</h1>
        <GuestCard key={openGuestId} guestId={openGuestId} onBack={closeCard} />
      </section>
    )
  }

  const selectedId = isNarrow ? null : (openGuestId ?? query.data?.items[0]?.guestId ?? null)

  // Первый гость открыт сам, но список обновляется и сортируется заново. Коснулись
  // карточки — гость закрепляется в адресе, и форма баллов под рукой не сменит хозяина.
  const pinCard = (): void => {
    if (openGuestId === null && selectedId !== null) {
      updateParams((next) => {
        next.set('guest', selectedId)
      })
    }
  }

  const exportBlock =
    isOwner && query.data !== undefined && query.data.items.length > 0 ? (
      <GuestExport filters={filters} search={search} />
    ) : null
  const filterCount = countFilters(filters)

  return (
    <section className="page guests">
      <header className="page__head page__head--row">
        <div>
          <h1 className="page__title">{t('guests.title')}</h1>
          <p className="page__subtitle">{t('guests.subtitle')}</p>
        </div>
        {isNarrow ? null : exportBlock}
      </header>

      <div className={selectedId === null ? 'guests__split guests__split--one' : 'guests__split'}>
        <div className="guests__list">
          <SearchBox value={q} onChange={setQuery} />

          <GuestSegments filters={filters} onChange={setFilters} />

          {/* Двенадцать полей — за кнопкой: частое уже в срезах, а список нужен сразу. */}
          <button
            className="guests__filters"
            type="button"
            aria-expanded={filtersOpen}
            aria-controls="guests-filters"
            onClick={() => {
              setFiltersOpen((open) => !open)
            }}
          >
            {t('guests.filter.label')}
            {filterCount === 0 ? null : <span className="segments__total">{filterCount}</span>}
          </button>
          <div id="guests-filters" hidden={!filtersOpen}>
            <GuestFiltersBar
              filters={filters}
              tiers={tierOptions.data?.tiers ?? null}
              tags={tagOptions.data ?? null}
              onChange={setFilters}
            />
          </div>

          {/* Ищут конкретного гостя — праздники не мешают. */}
          {narrowed ? null : <GuestBirthdays onOpen={openCard} />}

          {query.isPending ? (
            <div className="state" role="status">
              <p className="state__title">{t('common.loading')}</p>
            </div>
          ) : query.isError ? (
            <div className="state state--error" role="alert">
              <p className="state__title">{t('common.error.title')}</p>
              <p className="state__hint">{query.error.message}</p>
              <button
                className="button button--primary"
                type="button"
                onClick={() => {
                  void query.refetch()
                }}
              >
                {t('common.retry')}
              </button>
            </div>
          ) : query.data.items.length === 0 ? (
            narrowed ? (
              <div className="state" role="status">
                <p className="state__title">{t('guests.search.nothing')}</p>
                <p className="state__hint">
                  {t(search === '' ? 'guests.filter.nothingHint' : 'guests.search.nothingHint')}
                </p>
              </div>
            ) : (
              <div className="state">
                <p className="state__title">{t('guests.empty.title')}</p>
                <p className="state__hint">{t('guests.empty.hint')}</p>
              </div>
            )
          ) : (
            <>
              {narrowed ? (
                <p className="search__found" role="status">
                  {t('guests.search.found')}: {query.data.total}
                </p>
              ) : null}

              <GuestList
                rows={query.data.items}
                selectedId={selectedId}
                filters={filters}
                onOpen={openCard}
              />

              <nav className="pager" aria-label={t('common.pager.label')}>
                <button
                  className="button"
                  type="button"
                  disabled={offset === 0}
                  onClick={() => {
                    setOffset(Math.max(0, offset - GUESTS_PAGE_SIZE))
                  }}
                >
                  {t('common.pager.prev')}
                </button>
                <span className="pager__info">
                  {offset + 1}–{offset + query.data.items.length} {t('common.pager.of')}{' '}
                  {query.data.total}
                </span>
                <button
                  className="button"
                  type="button"
                  disabled={offset + query.data.items.length >= query.data.total}
                  onClick={() => {
                    setOffset(offset + GUESTS_PAGE_SIZE)
                  }}
                >
                  {t('common.pager.next')}
                </button>
              </nav>

              {isNarrow ? exportBlock : null}
            </>
          )}
        </div>

        {selectedId === null ? null : (
          <GuestCard key={selectedId} guestId={selectedId} onBack={null} onTouch={pinCard} />
        )}
      </div>
    </section>
  )
}
