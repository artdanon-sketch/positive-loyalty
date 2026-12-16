import type { ReactElement } from 'react'
import type { GuestReferralEarnings } from '@positive/contracts'

import { formatBaht } from '../../../shared/format/baht'
import { useT } from '../../../shared/i18n/i18n-context'

/**
 * Друзья гостя и что к выплате — внизу экрана «Друзья». docs/02, раздел 5.6.9.
 *
 * Владелец 07.12.2026: тот, кто привёл гостя, «должен увидеть, сколько он
 * заработал». Сумма — баллы и деньги вместе: заведение могло переключить гостю
 * способ награды, а заработал он и то и другое; итог — строкой выше. «К выплате» — только у тех,
 * кому заведение платит деньгами или уже платило.
 *
 * Имена друзей приходят сокращёнными с сервера: «Анна К.». Без имени — «Друг».
 */
export function ReferralEarnings({ data }: { data: GuestReferralEarnings }): ReactElement {
  const t = useT()
  const showCash = data.mode === 'CASH' || data.toPay !== 0 || data.paidOut > 0
  const hidden = data.friendsTotal - data.friends.length

  return (
    <div className="venue__earn">
      {showCash ? (
        <p className="venue__earnSub">
          {t('invite.toPay')
            .replace('{amount}', formatBaht(data.toPay))
            .replace('{paid}', formatBaht(data.paidOut))}
        </p>
      ) : null}
      <p className="venue__earnSub">
        {t('invite.earnedRecent').replace('{amount}', formatBaht(data.earnedRecent))}
      </p>

      <h2 className="card__sectionTitle">{t('invite.friends')}</h2>
      {data.friends.length === 0 ? (
        <p className="venue__inviteHint">{t('invite.friendsEmpty')}</p>
      ) : (
        <ul className="venue__friends">
          {data.friends.map((friend) => (
            <li className="venue__friend" key={friend.joinedAt + (friend.name ?? '')}>
              <span>
                {friend.name ?? t('invite.friendNoName')}
                <span className="venue__friendMeta">
                  {' · '}
                  {friend.purchases > 0
                    ? t('invite.friendPurchases').replace('{count}', String(friend.purchases))
                    : t('invite.friendWaiting')}
                </span>
              </span>
              <span className="venue__friendEarned">
                {friend.earned > 0 ? `+${formatBaht(friend.earned)}` : '—'}
              </span>
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 ? (
        <p className="venue__inviteHint">
          {t('invite.friendsMore').replace('{count}', String(hidden))}
        </p>
      ) : null}
    </div>
  )
}
