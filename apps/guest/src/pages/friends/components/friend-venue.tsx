import { useState } from 'react'
import type { ReactElement } from 'react'
import type { DirectoryVenue, WalletMembership } from '@positive/contracts'
import { formatBaht } from '../../../shared/format/baht'
import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { VenueInvite } from '../../card/components/venue-invite'
import { VenueLogo } from '../../card/components/venue-logo'
import { useReferralEarnings } from '../../card/hooks'
import { VenueQr } from './venue-qr'

export function FriendVenue({
  membership,
  venue,
}: {
  membership: WalletMembership
  venue: DirectoryVenue | undefined
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const [open, setOpen] = useState(false)
  // Список уже без null: заведения, где приглашение ничего не даёт, сюда не попадают.
  const reward = membership.inviteReward ?? 0
  // Кому заведение платит за друзей деньгами, тому «+50 вам» без ฿ читалось бы баллами.
  const cash = useReferralEarnings(membership.tenantId, true).data?.mode === 'CASH'

  return (
    <section className="friend-venue" aria-label={membership.brandName}>
      <div className="friend-venue__top">
        <VenueLogo tenantId={membership.tenantId} name={membership.brandName} />
        <b className="friend-venue__name">{membership.brandName}</b>
      </div>
      <div className="friend-venue__pills">
        <span className="pill pill--good">
          {reward > 0
            ? t('friends.you').replace(
                '{amount}',
                cash ? formatBaht(reward) : format.pointsNumber(reward),
              )
            : t('friends.youPercent')}
        </span>
        {venue?.welcome == null ? null : (
          <span className="pill pill--violet">
            {t('friends.friend').replace('{amount}', format.pointsNumber(venue.welcome.amount))}
          </span>
        )}
      </div>
      <div className="friend-venue__actions">
        <button
          className="friend-venue__share"
          type="button"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open)
          }}
        >
          {t('friends.share')}
        </button>
        <VenueQr membership={membership} />
      </div>
      {open ? (
        <VenueInvite
          membership={membership}
          onClose={() => {
            setOpen(false)
          }}
        />
      ) : null}
    </section>
  )
}
