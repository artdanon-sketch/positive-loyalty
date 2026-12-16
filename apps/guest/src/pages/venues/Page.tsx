import { useState } from 'react'
import type { ReactElement } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ListedVenue } from '@positive/contracts'
import { useNavigate } from 'react-router-dom'

import { EmptyState } from '../../shared/empty-state'
import { Trouble } from '../../shared/errors/trouble'
import { useTrouble } from '../../shared/errors/use-trouble'
import { useT } from '../../shared/i18n/i18n-context'
import { PinIcon, SearchIcon, TagIcon } from '../../shared/icons'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { useSession } from '../../shared/session/session-context'
import { BottomSheet } from '../../shared/sheet/bottom-sheet'
import { fetchWallet } from '../card/card-api'
import { rememberSelectedVenue, useVenueList, WALLET_QUERY_KEY } from '../card/hooks'

import { JoinSheet } from './components/join-sheet'
import { KindIcon } from './components/kind-icon'
import { VenueRow } from './components/venue-row'
import { alreadyAllowed, canLocate, useNear } from './use-near'
import { byDistance, distanceTo, filterVenues } from './venue-filter'
import { KIND_CHIP, KIND_LABEL, kindOf, KINDS } from './venue-kind'
import type { VenueKind } from './venue-kind'

/**
 * «Заведения» — где уже копятся баллы и куда можно вступить. docs/02, раздел 2.18.
 *
 * Картинку утвердил владелец 16.12.2026 («3 давай»): четыре–пять заведений на экране, свои и
 * новые отдельно, категория словами и значком, «Показать рядом» и «Сейчас есть акция».
 *
 * ФИЛЬТРЫ ТОЛЬКО ТЕ, ПО КОТОРЫМ ЕСТЬ ЧТО ПОКАЗАТЬ: пустой обещал бы заведения, которых нет.
 * Поэтому «рядом» видно, когда хоть у одного заведения задана точка.
 */
export function Page(): ReactElement {
  const t = useT()
  const navigate = useNavigate()
  const list = useVenueList()
  const trouble = useTrouble(list)
  // Подарки гостя — из кошелька: «дарит вам» у заведения, где они действуют. Обычно он уже в
  // кэше карты. Без своего опроса (staleTime: Infinity): тяжёлый кошелёк опрашивает карта.
  const { authGet, session } = useSession()
  const vouchers =
    useQuery({
      queryKey: WALLET_QUERY_KEY,
      queryFn: () => fetchWallet(authGet),
      enabled: session !== null,
      staleTime: Infinity,
    }).data?.vouchers ?? []

  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<VenueKind | null>(null)
  const [offers, setOffers] = useState(false)
  const [explain, setExplain] = useState(false)
  const [joining, setJoining] = useState<ListedVenue | null>(null)
  const near = useNear()

  const items = list.data?.items ?? []
  const kinds = KINDS.filter((value) => items.some((item) => kindOf(item) === value))
  const hasOffers = items.some((item) => item.offer !== null)
  const locatable = canLocate() && items.some((item) => item.point !== null)
  const from = locatable ? near.point : null
  // Акция кончилась, пока вкладка открыта, — кнопки фильтра нет, значит, и фильтра нет.
  const shown = filterVenues(items, { query, kind, offers: offers && hasOffers })
  const groups: readonly { title: string | null; venues: readonly ListedVenue[] }[] =
    from !== null
      ? [{ title: null, venues: byDistance(shown, from) }]
      : [
          { title: t('venues.mine'), venues: shown.filter((venue) => venue.points !== null) },
          { title: t('venues.new'), venues: shown.filter((venue) => venue.points === null) },
        ]

  const openCard = (tenantId: string): void => {
    rememberSelectedVenue(tenantId)
    // На главную с заменой записи: «Заведения» — вкладка, и «назад» с карты не должен
    // возвращать в неё. Шаг назад по истории отсюда мог увести за пределы приложения.
    void navigate('/', { replace: true })
  }

  const showNear = async (): Promise<void> => {
    if (near.point !== null) {
      near.off()
    } else if (await alreadyAllowed()) {
      near.ask()
    } else {
      setExplain(true)
    }
  }

  return (
    <main className="card screen venues">
      <ScreenHead title={t('venues.title')} />

      <div className="places__find">
        <SearchIcon />
        <input
          className="search"
          type="search"
          value={query}
          placeholder={t('venues.search')}
          aria-label={t('venues.search')}
          onChange={(event) => {
            setQuery(event.target.value)
          }}
        />
      </div>

      {kinds.length > 1 ? (
        <div className="chips" role="group" aria-label={t('venues.categories')}>
          {[null, ...kinds].map((value) => (
            <button
              key={value ?? 'all'}
              className="chip"
              type="button"
              aria-pressed={kind === value}
              onClick={() => {
                setKind(value)
              }}
            >
              {value === null ? null : <KindIcon kind={value} />}
              {t(value === null ? 'venues.category.all' : (KIND_CHIP[value] ?? KIND_LABEL[value]))}
            </button>
          ))}
        </div>
      ) : null}

      {locatable || hasOffers ? (
        <div className="places__modes">
          {locatable ? (
            <button
              aria-busy={near.asking}
              aria-pressed={from !== null}
              className="places__mode"
              disabled={near.asking}
              type="button"
              onClick={() => {
                void showNear()
              }}
            >
              <PinIcon />
              {t(
                near.asking
                  ? 'venues.near.asking'
                  : from === null
                    ? 'venues.near.show'
                    : 'venues.near.on',
              )}
            </button>
          ) : null}
          {hasOffers ? (
            <button
              aria-pressed={offers}
              className="places__mode"
              type="button"
              onClick={() => {
                setOffers((on) => !on)
              }}
            >
              <TagIcon />
              {t('venues.offers')}
            </button>
          ) : null}
        </div>
      ) : null}
      {near.problem === null ? null : (
        <p className="places__hint" role="status">
          {t(near.problem === 'DENIED' ? 'venues.near.denied' : 'venues.near.failed')}
        </p>
      )}

      {trouble !== null ? (
        <Trouble
          error={trouble}
          onRetry={() => {
            void list.refetch()
          }}
        />
      ) : list.isPending ? (
        <p className="card__stateHint" role="status">
          {t('venues.loading')}
        </p>
      ) : items.length === 0 ? (
        <EmptyState title={t('venues.empty.title')} text={t('venues.empty.text')} />
      ) : shown.length === 0 ? (
        <p className="card__stateHint">{t('venues.nothingFound')}</p>
      ) : (
        groups.map(({ title, venues }) =>
          venues.length === 0 ? null : (
            <div className="places" key={title ?? 'near'}>
              {title === null ? null : <h2 className="places__title">{title}</h2>}
              <ul className="places__list">
                {venues.map((venue) => (
                  <li key={venue.tenantId}>
                    <VenueRow
                      gifts={vouchers.filter((voucher) => voucher.tenantId === venue.tenantId)}
                      meters={distanceTo(venue, from)}
                      venue={venue}
                      onOpen={() => {
                        if (venue.points === null) {
                          setJoining(venue)
                        } else {
                          openCard(venue.tenantId)
                        }
                      }}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ),
        )
      )}

      {explain ? (
        <BottomSheet
          close={t('venues.notNow')}
          sub={t('venues.near.why')}
          title={t('venues.near.title')}
          onClose={() => {
            setExplain(false)
          }}
        >
          <button
            className="sheet__done"
            type="button"
            onClick={() => {
              setExplain(false)
              near.ask()
            }}
          >
            {t('venues.near.yes')}
          </button>
        </BottomSheet>
      ) : null}
      {joining === null ? null : (
        <JoinSheet
          venue={joining}
          onClose={() => {
            setJoining(null)
          }}
          onJoined={() => {
            openCard(joining.tenantId)
          }}
        />
      )}
    </main>
  )
}
