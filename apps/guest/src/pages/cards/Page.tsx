import { useState } from 'react'
import type { ReactElement } from 'react'
import type { WalletMembership } from '@positive/contracts'
import { Link } from 'react-router-dom'

import { useT } from '../../shared/i18n/i18n-context'
import { EmptyState } from '../../shared/empty-state'
import { Trouble } from '../../shared/errors/trouble'
import { useTrouble } from '../../shared/errors/use-trouble'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { GiftArt } from '../card/components/gift-art'
import { FriendTile } from '../card/components/venue-perks'
import { useGuestCatalog, useSelectedVenue, useVenuePage, useWallet } from '../card/hooks'
import { nearestGift } from '../card/nearest-gift'
import { groupCards } from '../card/shared-points'
import { useVenueBrands } from '../card/use-venue-brands'
import { CardTile } from './components/card-tile'
import { SharedCards } from './components/shared-cards'

/**
 * «Мои карты» — все заведения гостя плитками с балансом (у UDS — «Мои компании»).
 *
 * Плитка в цвете заведения (вид «Мозаика», 25.12.2026): гость узнаёт её на главной. Нажал —
 * главная открывается на этом заведении, с кодом под пальцем. Последними — подарок, на который
 * уже хватает или хватит раньше других, и «Позовите друга».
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
              return (
                <li key={first.tenantId} className="tiles__row">
                  {group.shared ? (
                    <SharedCards brands={brands} memberships={group.memberships} />
                  ) : (
                    <CardTile brand={brands.get(first.tenantId)} membership={first} />
                  )}
                </li>
              )
            })}
          {needle === '' ? <Extras memberships={memberships} /> : null}
        </ul>
      )}
    </main>
  )
}

function Extras({
  memberships,
}: {
  memberships: readonly WalletMembership[]
}): ReactElement | null {
  const catalog = useGuestCatalog()
  const gift = catalog.isSuccess
    ? nearestGift(catalog.data.items.filter((item) => item.imageUrl !== null))
    : null
  // Тот же выбор, что в «Друзьях»: плитка ведёт туда.
  const [inviting] = useSelectedVenue(memberships.filter((item) => item.inviteReward !== null))

  return (
    <>
      {gift === null ? null : (
        <li>
          <Link className="block block--gift" to={`/gift/${gift.id}`}>
            <GiftArt gift={gift} />
            <span className="block__chip">{gift.name}</span>
          </Link>
        </li>
      )}
      {inviting?.inviteReward == null ? null : (
        <li>
          <Friend membership={inviting} reward={inviting.inviteReward} />
        </li>
      )}
    </>
  )
}

/** Приглашают в то заведение, что открыто на главной: «Друзья» показывают его же. */
function Friend({
  membership,
  reward,
}: {
  membership: WalletMembership
  reward: number
}): ReactElement {
  return <FriendTile page={useVenuePage(membership.tenantId).data} reward={reward} />
}
