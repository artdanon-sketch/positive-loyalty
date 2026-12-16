import type { ReactElement } from 'react'
import type { GuestReferralEarnings } from '@positive/contracts'

import { formatBaht } from '../../../shared/format/baht'
import { useT } from '../../../shared/i18n/i18n-context'

/**
 * «Заработано на друзьях» внутри «Пригласить друга». docs/02, раздел 5.6.9.
 *
 * Владелец 07.12.2026: тот, кто привёл гостя, «должен увидеть, сколько он
 * заработал». Сумма — баллы и деньги вместе: заведение могло переключить гостю
 * способ награды, а заработал он и то и другое. «К выплате» — только у тех,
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
      <div className="venue__earnHero">
        <span className="venue__earnLabel">{t('invite.earnedTitle')}</span>
        <span className="venue__earnValue">{formatBaht(data.earned)}</span>
        <span className="venue__earnSub">
          {t('invite.earnedRecent').replace('{amount}', formatBaht(data.earnedRecent))}
        </span>
        {showCash ? (
          <span className="venue__earnSub">
            {t('invite.toPay')
              .replace('{amount}', formatBaht(data.toPay))
              .replace('{paid}', formatBaht(data.paidOut))}
          </span>
        ) : null}
      </div>

      <h4 className="venue__earnTitle">{t('invite.friends')}</h4>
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
