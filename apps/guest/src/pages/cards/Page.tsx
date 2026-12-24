import { useState } from 'react'
import type { ReactElement } from 'react'

import { useT } from '../../shared/i18n/i18n-context'
import { EmptyState } from '../../shared/empty-state'
import { Trouble } from '../../shared/errors/trouble'
import { useTrouble } from '../../shared/errors/use-trouble'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { useWallet } from '../card/hooks'
import { groupCards } from '../card/shared-points'
import { useVenueBrands } from '../card/use-venue-brands'
import { CardTile } from './components/card-tile'
import { SharedCards } from './components/shared-cards'

/**
 * «Мои карты» — все заведения гостя плитками с балансом (у UDS — «Мои компании»).
 *
 * Плитка в тоне карты заведения (вид A+C): гость узнаёт её на главной. Нажал —
 * главная открывается на этом заведении, с кодом под пальцем.
 *
 * Поиск появляется, когда карт больше шести: на трёх-четырёх он только занимает место.
 * Архива, как у UDS, нет: заведение, из которого гость ушёл, исчезает из кошелька само.
 */
const SEARCH_FROM = 7

export function Page(): ReactElement {
  const t = useT()
  const wallet = useWallet()
  const brands = useVenueBrands()
  const trouble = useTrouble(wallet)
  const [query, setQuery] = useState('')
  const memberships = wallet.data?.memberships ?? []
  const needle = query.trim().toLocaleLowerCase()
  const shown =
    needle === ''
      ? memberships
      : memberships.filter((m) => m.brandName.toLocaleLowerCase().includes(needle))

  return (
    <main className="card screen">
      <ScreenHead title={t('nav.cards')} />

      {memberships.length >= SEARCH_FROM ? (
        <input
          className="search"
          type="search"
          value={query}
          placeholder={t('cards.search')}
          aria-label={t('cards.search')}
          onChange={(event) => {
            setQuery(event.target.value)
          }}
        />
      ) : null}

      {trouble !== null ? (
        <Trouble
          error={trouble}
          onRetry={() => {
            void wallet.refetch()
          }}
        />
      ) : wallet.isSuccess && memberships.length === 0 ? (
        <EmptyState
          title={t('cards.empty.title')}
          text={t('cards.empty.text')}
          action={{ to: '/venues', label: t('cards.empty.action') }}
        />
      ) : (
        <ul className="tiles">
          {groupCards(memberships)
            .map((group) => ({
              ...group,
              // Поиск убирает плитки, а не то, что баллы общие.
              memberships: group.memberships.filter((membership) => shown.includes(membership)),
            }))
            .map((group) => {
              const [first] = group.memberships
              if (first === undefined) {
                return null
              }
              return group.shared ? (
                <li key={first.tenantId} className="tiles__shared">
                  <SharedCards brands={brands} memberships={group.memberships} />
                </li>
              ) : (
                <li key={first.tenantId}>
                  <CardTile brand={brands.get(first.tenantId)} membership={first} />
                </li>
              )
            })}
        </ul>
      )}
    </main>
  )
}
