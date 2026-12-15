import { useState } from 'react'
import type { ReactElement } from 'react'
import type { WalletMembership } from '@positive/contracts'
import { Link, useNavigate } from 'react-router-dom'

import { useFormat, useT } from '../../shared/i18n/i18n-context'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { CardError } from '../card/components/card-error'
import { rememberSelectedVenue, useWallet } from '../card/hooks'
import { nameInitial, toneStyle, venueTone } from '../card/venue-tone'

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
  const [query, setQuery] = useState('')
  const memberships = wallet.data?.memberships ?? []
  const needle = query.trim().toLocaleLowerCase()
  const shown =
    needle === ''
      ? memberships
      : memberships.filter((m) => m.brandName.toLocaleLowerCase().includes(needle))

  return (
    <main className="card screen">
      <ScreenHead title={t('cards.title')} />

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

      {wallet.isError ? (
        <CardError
          message={wallet.error.message}
          onRetry={() => {
            void wallet.refetch()
          }}
        />
      ) : wallet.isSuccess && memberships.length === 0 ? (
        <section className="card__state">
          <h2 className="card__stateTitle">{t('cards.empty.title')}</h2>
          <p className="card__stateHint">{t('cards.empty.text')}</p>
          <Link className="row-button" to="/venues">
            {t('cards.empty.action')}
          </Link>
        </section>
      ) : (
        <ul className="tiles">
          {shown.map((membership) => (
            <li key={membership.tenantId}>
              <CardTile membership={membership} />
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}

function CardTile({ membership }: { membership: WalletMembership }): ReactElement {
  const format = useFormat()
  const t = useT()
  const navigate = useNavigate()

  return (
    <button
      className="tile"
      type="button"
      style={toneStyle(venueTone(membership.tenantId))}
      onClick={() => {
        rememberSelectedVenue(membership.tenantId)
        void navigate('/')
      }}
    >
      <span className="tile__cover" aria-hidden="true">
        <span className="tile__logo">{nameInitial(membership.brandName)}</span>
      </span>
      <span className="tile__balance" data-numeric="">
        {format.pointsNumber(membership.points)}
        <span className="tile__coin" aria-hidden="true" />
        <span className="visually-hidden">{` ${format.pointsUnit(membership.points)}`}</span>
      </span>
      <span className="tile__name">{membership.brandName}</span>
      {membership.tier === null ? null : (
        <span className="tile__tier">
          {t('cards.tier').replace('{name}', membership.tier.name)}
        </span>
      )}
    </button>
  )
}
