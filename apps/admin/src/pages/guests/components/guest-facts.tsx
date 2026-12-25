import type { AdminGuestCard } from '@positive/contracts'
import type { ReactElement } from 'react'

import { fill } from '../../../shared/format/fill'
import { formatBirthday, formatDateTime } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import { SOURCE_LABELS } from '../labels'

/** Что ещё известно о госте: праздник, последний визит, откуда пришёл и кого привёл. */
export function GuestFacts({ card }: { card: AdminGuestCard }): ReactElement {
  const t = useT()

  return (
    <section aria-labelledby="guest-facts-title">
      <h3 className="guest-card__section" id="guest-facts-title">
        {t('guestCard.about')}
      </h3>
      <dl className="profile__facts">
        <div>
          <dt>{t('guests.col.birthday')}</dt>
          <dd>
            {card.birthday == null ? t('guests.birthday.none') : formatBirthday(card.birthday)}
          </dd>
        </div>
        <div>
          <dt>{t('guestCard.lastVisit')}</dt>
          <dd>{formatDateTime(card.lastVisitAt)}</dd>
        </div>
        {card.referral.invitedBy === null ? null : (
          <div>
            <dt>{t('guestCard.referral.invitedBy')}</dt>
            <dd>{card.referral.invitedBy.displayName ?? t('guestCard.referral.noName')}</dd>
          </div>
        )}
        {card.referral.invited === 0 ? null : (
          <div>
            <dt>{t('guestCard.referral.invited')}</dt>
            <dd>
              {fill(t('guestCard.referral.count'), {
                invited: card.referral.invited,
                rewarded: card.referral.rewarded,
              })}
            </dd>
          </div>
        )}
        <div>
          <dt>{t('guests.col.source')}</dt>
          <dd>
            {card.channel === null
              ? t(SOURCE_LABELS[card.source])
              : `${t(SOURCE_LABELS[card.source])}, ${card.channel.name}`}
          </dd>
        </div>
      </dl>
    </section>
  )
}
