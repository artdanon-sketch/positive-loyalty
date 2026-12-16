import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'
import type { VenuePage, WalletMembership, WalletVoucher } from '@positive/contracts'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { FriendsIcon } from '../../../shared/icons'
import { Bar } from '../../../shared/bar'
import { useGuestCatalog } from '../hooks'
import { giftPriceText, nearestGift, venueGifts } from '../nearest-gift'
import { tierWays } from '../tier-ways'
import { voucherExpiryText } from '../voucher-expiry'

/**
 * Под картой заведения (макет 3, владелец 16.12.2026): дорога к следующему статусу,
 * ближайший подарок и «Позовите друга». Плитки нет, если сказать нечего.
 *
 * ПОЛОСКА СТАТУСА — С СЕРВЕРА: условия «любое из», и доля считается по ближайшему
 * (core/tiers.ts, `tierShare`). Сервер старше карты её не прислал — остаются слова.
 *
 * ДРУЗЬЯ — ССЫЛКОЙ НА СВОЙ ЭКРАН, и только там, где приглашение что-то принесёт
 * (`inviteReward`, решает сервер).
 */
export function VenuePerks({
  membership,
  page,
  vouchers,
}: {
  membership: WalletMembership
  page: VenuePage | undefined
  vouchers: readonly WalletVoucher[]
}): ReactElement {
  const own = vouchers.filter((voucher) => voucher.tenantId === membership.tenantId)

  return (
    <>
      <div className="perks">
        <NextTier membership={membership} page={page} />
        <NearestGift membership={membership} />
      </div>
      {own.length > 0 ? <VoucherTile vouchers={own} /> : null}
      {membership.inviteReward === null ? null : (
        <CallFriend page={page} reward={membership.inviteReward} />
      )}
    </>
  )
}

function NextTier({
  membership: { nextTier },
  page,
}: {
  membership: WalletMembership
  page: VenuePage | undefined
}): ReactElement | null {
  const t = useT()
  const format = useFormat()

  if (nextTier === null) {
    return null
  }

  const title = t('status.until').replace('{name}', nextTier.name)

  return (
    <Link className="perk" to="/status">
      <b className="perk__title">{title}</b>
      {page?.progress == null ? null : <Bar label={title} share={page.progress} />}
      <span className="perk__note">{tierWays(nextTier, t, format)}</span>
    </Link>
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

  return (
    <section className="perk" aria-labelledby="near-gift">
      <b className="perk__title" id="near-gift">
        {t('gift.near')}
      </b>
      <Bar
        done={gift.affordable}
        label={gift.name}
        share={gift.affordable ? 1 : membership.points / gift.pointsPrice}
      />
      <span className="perk__note">
        {gift.name} —{' '}
        {gift.affordable
          ? t('gift.enough')
          : giftPriceText(gift, membership.points, t, format.points)}
      </span>
    </section>
  )
}

function CallFriend({
  page,
  reward,
}: {
  page: VenuePage | undefined
  reward: number
}): ReactElement {
  const t = useT()
  const format = useFormat()
  // Кому заведение платит за друзей деньгами, тому «50 баллов» — неправда.
  const mine = page?.friendReward === 'CASH' ? format.bahtShort : format.points
  const gains = [
    reward > 0 ? t('home.friendMe').replace('{amount}', mine(reward)) : t('home.friendShare'),
    page?.welcome == null
      ? null
      : t('home.friendHim').replace('{amount}', format.points(page.welcome.amount)),
  ]

  return (
    <Link className="perk perk--row" to="/friends">
      <span className="perk__icon" aria-hidden="true">
        <FriendsIcon />
      </span>
      <span className="perk__text">
        <b className="perk__title">{t('home.friend')}</b>
        <span className="perk__note">{gains.filter((gain) => gain !== null).join(', ')}</span>
      </span>
      <span className="perk__go" aria-hidden="true">
        ›
      </span>
    </Link>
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
