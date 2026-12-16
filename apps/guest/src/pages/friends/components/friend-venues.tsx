import { FriendVenue } from './friend-venue'
import type { ReactElement } from 'react'
import { EmptyState } from '../../../shared/empty-state'
import { useT } from '../../../shared/i18n/i18n-context'
import { useVenueDirectory, useWallet } from '../../card/hooks'

export function FriendVenues(): ReactElement {
  const t = useT()
  const wallet = useWallet()
  const directory = useVenueDirectory()
  const invitable = (wallet.data?.memberships ?? []).filter((m) => m.inviteReward !== null)

  if (wallet.isSuccess && invitable.length === 0) {
    return (
      <EmptyState
        title={t('friends.empty.title')}
        text={t('friends.empty.text')}
        action={{ to: '/venues', label: t('cards.empty.action') }}
      />
    )
  }

  return (
    <ul className="friend-venues">
      {invitable.map((membership) => (
        <li key={membership.tenantId}>
          <FriendVenue
            membership={membership}
            venue={directory.data?.items.find((v) => v.tenantId === membership.tenantId)}
          />
        </li>
      ))}
    </ul>
  )
}
