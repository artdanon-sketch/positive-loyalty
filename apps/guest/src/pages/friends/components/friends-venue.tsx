import { useState } from 'react'
import type { ReactElement } from 'react'
import type { VenueFriends, WalletMembership } from '@positive/contracts'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { inviteLink } from '../../../shared/invite/invite-link'
import {
  usePartnerProgress,
  useReferral,
  useReferralEarnings,
  useVenueFriends,
} from '../../card/hooks'
import { shareInvite } from '../share-invite'
import { HowItWorks } from './how-it-works'
import { MyNetwork } from './my-network'
import { PartnerRoad } from './partner-road'
import { VenueQr } from './venue-qr'

/**
 * Приглашение в одно заведение: что получит каждый, одна кнопка и QR для друга рядом; ниже —
 * за что именно платят и «Моя сеть».
 *
 * КОД ПРИГЛАШЕНИЯ — СРАЗУ, для открытого заведения: окно «Поделиться» телефон открывает
 * только по живому нажатию, ждать в нём ответа сервера нельзя.
 */
export function FriendsVenue({ membership }: { membership: WalletMembership }): ReactElement {
  const t = useT()
  const { tenantId, brandName } = membership
  const friends = useVenueFriends(tenantId)
  const referral = useReferral(tenantId, true)
  const earnings = useReferralEarnings(tenantId, true)
  const road = usePartnerProgress()
  const partner = road?.state === 'PARTNER'
  const [sent, setSent] = useState<'shared' | 'copied' | 'failed' | null>(null)

  const code = referral.data?.enabled === true ? referral.data.code : null
  const cash = (friends.data ?? earnings.data)?.mode === 'CASH'

  const link = code === null ? null : inviteLink(tenantId, code)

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
        <Gains
          partner={partner}
          cash={cash}
          friends={friends.data}
          reward={friends.data?.reward ?? membership.inviteReward ?? 0}
        />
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

      {road === undefined ? null : <PartnerRoad progress={road} />}
      {/* Партнёру за новых гостей платят деньгами — баллы больше не обещаем. */}
      {partner ? null : <HowItWorks cash={cash} friends={friends.data} />}
      <MyNetwork earnings={earnings.data} friends={friends.data} cash={cash} />
    </>
  )
}

/** «Вам 85 · другу 120». Разовой награды нет — вместо неё процент с его покупок. */
function Gains({
  friends,
  reward,
  cash,
  partner,
}: {
  friends: VenueFriends | undefined
  /** Из кошелька: видно сразу, пока «Друзья» ещё загружаются. */
  reward: number
  cash: boolean
  partner: boolean
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const welcome = friends?.welcome ?? null
  const pct = friends?.circles.find((circle) => circle.level === 1)?.pct ?? 0

  return (
    <div className="gains">
      {partner ? null : (
        <p className="gains__side">
          <span>{t('friends.me')}</span>
          {reward > 0 ? (
            <>
              <b data-numeric="">{cash ? format.bahtShort(reward) : format.pointsNumber(reward)}</b>
              <span>{cash ? '' : format.pointsUnit(reward)}</span>
              <small>{t('friends.afterBuy')}</small>
              {pct > 0 ? (
                <small className="gains__plus">
                  {t('friends.plusShare').replace('{pct}', format.percent(pct))}
                </small>
              ) : null}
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
      )}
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
