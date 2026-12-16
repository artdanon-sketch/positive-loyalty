import type { ReactElement } from 'react'
import type { GuestReferralEarnings, VenueFriends } from '@positive/contracts'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { nameInitial } from '../../card/venue-tone'

const FAR_CIRCLES = { 2: 'friends.circle.2', 3: 'friends.circle.3' } as const

/**
 * «Моя сеть». Владелец 16.12.2026: «добавить скольких пригласил или кого и кто из них пришел…
 * видеть контакты можно только своего круга кого пригласил». docs/02, раздел 5.6.9.
 *
 * ПОИМЁННО — ТОЛЬКО СВОИ, и только имя: телефон гость давал заведению, а не другу. Сервер
 * ничего больше и не присылает. Дальние круги — числом и только там, где заведение настроило
 * с них процент.
 */
export function MyNetwork({
  friends,
  earnings,
  cash,
}: {
  /** undefined — сервер старше экрана: остаются итог и список. */
  friends: VenueFriends | undefined
  earnings: GuestReferralEarnings | undefined
  cash: boolean
}): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const invited = friends?.invited ?? earnings?.friendsTotal
  const earned = friends?.earned ?? earnings?.earned
  const amount = cash ? format.bahtShort : format.pointsNumber

  if (invited === undefined || earned === undefined) {
    return null
  }

  const list = earnings?.friends ?? []
  const hidden = invited - list.length
  const far = (friends?.circles ?? []).filter((circle) => circle.level > 1)
  const owed =
    earnings !== undefined &&
    (earnings.mode === 'CASH' || earnings.toPay !== 0 || earnings.paidOut > 0)

  return (
    <section className="network" aria-labelledby="network-title">
      <h2 className="card__sectionTitle" id="network-title">
        {t('network.title')}
      </h2>

      <dl className="network__stats">
        <div>
          <dt>{t('network.invited')}</dt>
          <dd data-numeric="">{invited}</dd>
        </div>
        {friends === undefined ? null : (
          <div>
            <dt>{t('network.came')}</dt>
            <dd data-numeric="">{friends.came}</dd>
          </div>
        )}
        <div>
          <dt>{cash ? t('network.earnedCash') : t('network.earned')}</dt>
          <dd data-numeric="">{amount(earned)}</dd>
        </div>
      </dl>

      {owed ? (
        <p className="network__note">
          {t('invite.toPay')
            .replace('{amount}', format.bahtShort(earnings.toPay))
            .replace('{paid}', format.bahtShort(earnings.paidOut))}
        </p>
      ) : null}

      {invited === 0 ? (
        <p className="network__note">{t('invite.friendsEmpty')}</p>
      ) : (
        <ul className="network__list">
          {list.map((friend) => {
            const name = friend.name ?? t('network.noName')
            const came = friend.purchases > 0

            return (
              <li key={friend.joinedAt + name}>
                <span className={came ? 'network__face network__face--came' : 'network__face'}>
                  {nameInitial(name)}
                </span>
                <span className="network__who">
                  <b>{name}</b>
                  <small>
                    {came
                      ? t('invite.friendPurchases').replace('{count}', String(friend.purchases))
                      : t('network.waiting')}
                    {' · '}
                    {t('network.since').replace('{date}', format.date(friend.joinedAt))}
                  </small>
                </span>
                <b className="network__earned" data-numeric="">
                  {friend.earned > 0 ? `+${amount(friend.earned)}` : '—'}
                </b>
              </li>
            )
          })}
        </ul>
      )}
      {hidden > 0 && list.length > 0 ? (
        <p className="network__note">
          {t('invite.friendsMore').replace('{count}', String(hidden))}
        </p>
      ) : null}

      {far.length === 0 ? null : (
        <ul className="circles__list">
          {far.map((circle) => (
            <li className="circle" key={circle.level}>
              <b className="circle__pct" data-numeric="">
                {format.percent(circle.pct)}%
              </b>
              <span className="circle__who">
                <b>{t(FAR_CIRCLES[circle.level === 2 ? 2 : 3])}</b>
                <small>
                  {circle.friends === 0
                    ? t('friends.nobody')
                    : format.count('people', circle.friends)}
                </small>
              </span>
              <b className="circle__earned" data-numeric="">
                {circle.earned > 0 ? `+${amount(circle.earned)}` : '0'}
              </b>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
