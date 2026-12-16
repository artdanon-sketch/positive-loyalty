import { useState } from 'react'
import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'
import type { WalletMembership, WalletVoucher } from '@positive/contracts'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { formatBaht } from '../../../shared/format/baht'
import { useGuestCatalog, useReferral, useReferralEarnings } from '../hooks'
import { giftPriceText, nearestGift, venueGifts } from '../nearest-gift'
import { voucherExpiryText } from '../voucher-expiry'
import { VenueInvite } from './venue-invite'

/**
 * Что под картой заведения на первом экране (вид A+C, 12.12.2026).
 *
 * ШТАМПОВ НЕТ — ЕСТЬ БЛИЖАЙШИЙ ПОДАРОК. Макет ставит сюда карточку штампов,
 * «только если у заведения есть такая акция». STAMP_CARD есть в схеме как вид
 * акции, но ни движка штампов, ни поля в кошельке гостя нет — показывать нечего.
 * Поэтому здесь ближайший подарок «За баллы»: полоска честная, потому что и
 * цена, и баланс известны.
 *
 * ПЛИТКА ДРУЗЕЙ — только там, где приглашение что-то принесёт (`inviteReward`,
 * решает сервер). До первого нажатия — «Пригласить друга» и что за это дают:
 * запрос `referral` заводит гостю код, и делать это при каждом взгляде на карту
 * незачем (ревью вида A+C). После — «Заработано на друзьях» суммой журнала
 * (`?detail=1`, круг 3, В1); API без `earned` — без суммы, а не «0».
 *
 * ПОДАРОК-ПРОМОКОД — плиткой со ссылкой на «Ваши подарки» ниже: там код крупно
 * и шаги «как воспользоваться». Здесь только напоминание, что он есть.
 */
export function VenuePerks({
  membership,
  vouchers,
}: {
  membership: WalletMembership
  vouchers: readonly WalletVoucher[]
}): ReactElement | null {
  const [inviteOpen, setInviteOpen] = useState(false)
  const own = vouchers.filter((voucher) => voucher.tenantId === membership.tenantId)
  const invitable = membership.inviteReward !== null

  return (
    <>
      <NearestGift membership={membership} />
      {invitable || own.length > 0 ? (
        <div className="perks">
          {invitable ? (
            <FriendsTile
              membership={membership}
              open={inviteOpen}
              onToggle={() => {
                setInviteOpen((value) => !value)
              }}
            />
          ) : null}
          {own.length > 0 ? <VoucherTile vouchers={own} /> : null}
        </div>
      ) : null}
      {invitable && inviteOpen ? (
        <VenueInvite
          membership={membership}
          onClose={() => {
            setInviteOpen(false)
          }}
        />
      ) : null}
    </>
  )
}

function NearestGift({ membership }: { membership: WalletMembership }): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const catalog = useGuestCatalog()
  const gift = catalog.isSuccess
    ? nearestGift(venueGifts(catalog.data.items, membership.tenantId))
    : null

  if (gift === null) {
    return null
  }

  const share = gift.affordable ? 1 : Math.min(1, Math.max(0, membership.points / gift.pointsPrice))

  return (
    <section className="near-gift" aria-labelledby="near-gift-title">
      <div className="near-gift__head">
        <span className="near-gift__label" id="near-gift-title">
          {t('gift.near')}
        </span>
        <b className="near-gift__price" data-numeric="">
          {giftPriceText(gift, membership.points, t, format.points)}
        </b>
      </div>
      <b className="near-gift__name">{gift.name}</b>
      <span
        className="near-gift__bar"
        role="progressbar"
        aria-label={gift.name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share * 100)}
      >
        <span className="near-gift__fill" style={{ inlineSize: `${String(share * 100)}%` }} />
      </span>
      {gift.affordable ? <span className="near-gift__hint">{t('gift.ready')}</span> : null}
    </section>
  )
}

function FriendsTile({
  membership,
  open,
  onToggle,
}: {
  membership: WalletMembership
  open: boolean
  onToggle: () => void
}): ReactElement {
  const t = useT()
  const format = useFormat()
  // Наблюдает тот же запрос, что раскрытое приглашение, но сам его не начинает.
  const referral = useReferral(membership.tenantId, false)
  // Сводка «Заработано на друзьях» кода не заводит — её можно спросить сразу: без неё
  // гость, которому заведение платит деньгами, читал бы «вам 50 баллов» (стенд 16.12.2026).
  const earnings = useReferralEarnings(membership.tenantId, true)
  const cash = earnings.data?.mode === 'CASH'
  const earned = cash ? earnings.data?.earned : referral.data?.earned
  const invited = referral.data?.invited ?? earnings.data?.friendsTotal ?? 0
  const reward = membership.inviteReward ?? 0
  const amount = (value: number): string => (cash ? formatBaht(value) : format.points(value))

  const note =
    invited > 0
      ? t('friends.count').replace('{n}', String(invited))
      : reward > 0
        ? t(cash ? 'friends.callCash' : 'friends.call').replace('{points}', amount(reward))
        : t(cash ? 'friends.callShareCash' : 'friends.callShare')

  return (
    <button
      className="perk perk--friends"
      type="button"
      aria-expanded={open}
      aria-controls={`invite-${membership.tenantId}`}
      onClick={onToggle}
    >
      <span className="perk__title">
        {earned === undefined ? t('invite.open') : t('friends.title')}
      </span>
      {earned === undefined ? null : (
        <b className="perk__big" data-numeric="">
          {amount(earned)}
        </b>
      )}
      <span className="perk__note">{note}</span>
    </button>
  )
}

function VoucherTile({ vouchers }: { vouchers: readonly WalletVoucher[] }): ReactElement | null {
  const t = useT()
  const [first] = vouchers

  if (first === undefined) {
    return null
  }

  return (
    <Link className="perk perk--voucher" to="/gifts">
      <span className="perk__title">
        <span aria-hidden="true">🎁 </span>
        {first.title ?? t('card.vouchers.noTitle')}
      </span>
      <b className="perk__code">{first.code}</b>
      <span className="perk__note">
        {voucherExpiryText(first.expiresInDays, t)}
        {vouchers.length > 1
          ? ` · ${t('voucherTile.more').replace('{n}', String(vouchers.length - 1))}`
          : ''}
      </span>
    </Link>
  )
}
