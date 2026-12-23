import { useState } from 'react'
import type { ReactElement } from 'react'

import { useT } from '../../shared/i18n/i18n-context'
import { EmptyState } from '../../shared/empty-state'
import { Trouble } from '../../shared/errors/trouble'
import { useTrouble } from '../../shared/errors/use-trouble'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { useWallet } from '../card/hooks'
import { useVenueBrands } from '../card/use-venue-brands'
import { CardTile } from './components/card-tile'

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
          {shown.map((membership) => (
            <li key={membership.tenantId}>
              <CardTile brand={brands.get(membership.tenantId)} membership={membership} />
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
