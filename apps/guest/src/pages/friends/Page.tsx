import type { ReactElement } from 'react'

import { EmptyState } from '../../shared/empty-state'
import { Trouble } from '../../shared/errors/trouble'
import { useTrouble } from '../../shared/errors/use-trouble'
import { useT } from '../../shared/i18n/i18n-context'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { VenueSwitch } from '../card/components/venue-switch'
import { useSelectedVenue, useWallet } from '../card/hooks'
import { FriendHistory } from './components/friend-history'
import { FriendsVenue } from './components/friends-venue'

/**
 * «Друзья» (макет 5, владелец 16.12.2026). docs/02, раздел 2.5.
 *
 * Одно заведение на экране, как на главной, и выбор у них общий: у каждого свои награды и
 * проценты. Только заведения, где приглашение что-то даёт (`inviteReward !== null`, решает
 * сервер): остальные обещали бы пустоту.
 */
export function Page(): ReactElement {
  const t = useT()
  const wallet = useWallet()
  const trouble = useTrouble(wallet)
  const invitable = (wallet.data?.memberships ?? []).filter((m) => m.inviteReward !== null)
  const [selected, select] = useSelectedVenue(invitable)

  return (
    <main className="card screen">
      <ScreenHead title={t('nav.friends')} />

      {trouble !== null ? (
        <Trouble
          error={trouble}
          onRetry={() => {
            void wallet.refetch()
          }}
        />
      ) : selected !== null ? (
        <>
          {invitable.length > 1 ? (
            <VenueSwitch
              memberships={invitable}
              selected={selected.tenantId}
              onSelect={select}
              addable={false}
            />
          ) : null}
          <FriendsVenue key={selected.tenantId} membership={selected} />
          <details className="friends-history">
            <summary>{t('friends.history')}</summary>
            <FriendHistory />
          </details>
        </>
      ) : wallet.isSuccess ? (
        <EmptyState
          title={t('friends.empty.title')}
          text={t('friends.empty.text')}
          action={{ to: '/venues', label: t('cards.empty.action') }}
        />
      ) : null}
    </main>
  )
}
