import { useState } from 'react'
import type { ReactElement } from 'react'
import type { VenueFriends, WalletMembership } from '@positive/contracts'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { inviteLink } from '../../../shared/invite/invite-link'
import { ReferralEarnings } from '../../card/components/referral-earnings'
import { useReferral, useReferralEarnings, useVenueFriends } from '../../card/hooks'
import { shareInvite } from '../share-invite'
import { VenueQr } from './venue-qr'

const CIRCLES = ['friends.circle.1', 'friends.circle.2', 'friends.circle.3'] as const

/**
 * Приглашение в одно заведение: что получит каждый, одна кнопка и QR для друга рядом; ниже —
 * сколько принёс каждый круг и сами друзья.
 *
 * КОД ПРИГЛАШЕНИЯ — СРАЗУ, для открытого заведения: окно «Поделиться» телефон открывает
 * только по живому нажатию, ждать в нём ответа сервера нельзя.
 */
export function FriendsVenue({ membership }: { membership: WalletMembership }): ReactElement {
  const t = useT()
  const format = useFormat()
  const { tenantId, brandName } = membership
  const friends = useVenueFriends(tenantId)
  const referral = useReferral(tenantId, true)
  const earnings = useReferralEarnings(tenantId, true)
  const [sent, setSent] = useState<'shared' | 'copied' | 'failed' | null>(null)

  const code = referral.data?.enabled === true ? referral.data.code : null
  const cash = (friends.data ?? earnings.data)?.mode === 'CASH'
  const amount = cash ? format.bahtShort : format.points

  const link = code === null ? null : inviteLink(tenantId, code)
  // Сервер старше экрана кругов не знает, но итог отдаёт.
  const total = friends.data?.earned ?? earnings.data?.earned

  const onInvite = async (): Promise<void> => {
    if (link === null) {
      await referral.refetch()
      return
    }
    const text = t('invite.shareText').replace('{venue}', brandName)
    setSent(await shareInvite({ url: link, title: brandName, text }))
  }

  return (
    <>
      <section className="invite-card" aria-label={brandName}>
        <Gains cash={cash} friends={friends.data} reward={membership.inviteReward ?? 0} />
        <div className="invite-card__actions">
          <button
            className="invite-card__main"
            disabled={referral.isFetching && code === null}
            type="button"
            onClick={() => {
              void onInvite()
            }}
          >
            {t('invite.open')}
          </button>
          <VenueQr membership={membership} />
        </div>
        <p className="invite-card__note" role="status">
          {referral.isError && code === null
            ? t('invite.error')
            : referral.isSuccess && code === null
              ? t('invite.off')
              : sent === 'copied'
                ? t('invite.copied')
                : t('friends.near')}
        </p>
        {link !== null && sent === 'failed' ? <p className="invite-card__link">{link}</p> : null}
        {code === null ? null : (
          <p className="invite-card__note">{t('invite.code').replace('{code}', code)}</p>
        )}
      </section>

      {friends.data === undefined || friends.data.circles.length === 0 ? null : (
        <section className="circles" aria-labelledby="circles-title">
          <h2 className="card__sectionTitle" id="circles-title">
            {t('friends.circles')}
          </h2>
          <ul className="circles__list">
            {friends.data.circles.map((circle) => (
              <li
                className={circle.friends === 0 ? 'circle circle--empty' : 'circle'}
                key={circle.level}
              >
                <b className="circle__pct" data-numeric="">
                  {format.percent(circle.pct)}%
                </b>
                <span className="circle__who">
                  <b>{t(CIRCLES[circle.level - 1] ?? 'friends.circle.3')}</b>
                  <small>
                    {circle.friends === 0
                      ? t('friends.nobody')
                      : format.count('people', circle.friends)}
                  </small>
                </span>
                <b className="circle__earned" data-numeric="">
                  {circle.earned > 0
                    ? `+${(cash ? format.bahtShort : format.pointsNumber)(circle.earned)}`
                    : '0'}
                </b>
              </li>
            ))}
          </ul>
        </section>
      )}
      {total === undefined ? null : (
        <div className="friends-sum">
          {(friends.data?.rewards ?? 0) > 0 ? (
            <p className="friends-total friends-total--part">
              <span>{t('friends.rewards')}</span>
              <span data-numeric="">{amount(friends.data?.rewards ?? 0)}</span>
            </p>
          ) : null}
          <p className="friends-total">
            <span>{t('friends.total')}</span>
            <b data-numeric="">{amount(total)}</b>
          </p>
        </div>
      )}

      {referral.data !== undefined && referral.data.reward > 0 ? (
        <p className="friends-note">
          {t('invite.stats')
            .replace('{invited}', String(referral.data.invited))
            .replace('{rewarded}', String(referral.data.rewarded))
            .replace('{limit}', String(referral.data.limit))}
        </p>
      ) : null}
      {earnings.data === undefined ? null : <ReferralEarnings data={earnings.data} />}
    </>
  )
}

/** «Вам 85 · другу 120». Разовой награды нет — вместо неё процент с его покупок. */
function Gains({
  friends,
  reward,
  cash,
}: {
  friends: VenueFriends | undefined
  /** Из кошелька: видно сразу, пока «Друзья» ещё загружаются. */
  reward: number
  cash: boolean
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const welcome = friends?.welcome ?? null
  const pct = friends?.circles.find((circle) => circle.level === 1)?.pct ?? 0

  return (
    <div className="gains">
      <p className="gains__side">
        <span>{t('friends.me')}</span>
        {reward > 0 ? (
          <>
            <b data-numeric="">{cash ? format.bahtShort(reward) : format.pointsNumber(reward)}</b>
            <span>{cash ? '' : format.pointsUnit(reward)}</span>
            <small>{t('friends.afterBuy')}</small>
          </>
        ) : pct > 0 ? (
          <>
            <b data-numeric="">{format.percent(pct)}%</b>
            <small>{t('friends.eachBuy')}</small>
          </>
        ) : (
          <small>{t('home.friendShare')}</small>
        )}
      </p>
      {welcome === null ? null : (
        <p className="gains__side">
          <span>{t('friends.him')}</span>
          <b data-numeric="">{format.pointsNumber(welcome.amount)}</b>
          <span>{format.pointsUnit(welcome.amount)}</span>
          <small>{t(welcome.trigger === 'ON_JOIN' ? 'friends.onVisit' : 'friends.onBuy')}</small>
        </p>
      )}
    </div>
  )
}
