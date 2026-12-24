import type { ReactElement } from 'react'
import type { VenuePage, WalletMembership, WalletVoucher } from '@positive/contracts'
import { Link } from 'react-router-dom'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { voucherExpiryText } from '../voucher-expiry'

/**
 * Две яркие плитки под подарками (вид «Мозаика», владелец 25.12.2026): статус и друзья.
 * Дорога к следующему статусу — внутри «Моего статуса», в одном нажатии.
 *
 * СТАВКА — С СЕРВЕРА, посчитанная для статуса гостя тем же кодом, что у кассы. Не пришла —
 * её нет: обещать процент наугад нельзя.
 */
export function VenuePerks({
  membership,
  terms,
}: {
  membership: WalletMembership
  terms: VenuePage | undefined
}): ReactElement {
  return (
    <div className="duo">
      <StatusTile tier={membership.tier?.name ?? null} terms={terms} />
      {membership.inviteReward === null ? null : (
        <FriendTile page={terms} reward={membership.inviteReward} />
      )}
    </div>
  )
}

function StatusTile({
  tier,
  terms,
}: {
  tier: string | null
  terms: VenuePage | undefined
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const rate =
    terms === undefined || terms.earnRate === 0
      ? null
      : `${format.percent(terms.earnRate)}% ${t(terms.mode === 'DISCOUNT' ? 'rates.discount' : 'rates.back')}`

  return (
    <Link className="block block--status" to="/status">
      <span>{t('home.status')}</span>
      <b className="block__big">{tier ?? t('home.terms')}</b>
      {rate === null ? null : <span>{rate}</span>}
    </Link>
  )
}

/** Есть только там, где приглашение что-то принесёт (`inviteReward`, решает сервер). */
export function FriendTile({
  page,
  reward,
}: {
  page: VenuePage | undefined
  reward: number
}): ReactElement {
  const t = useT()
  const format = useFormat()
  // Кому заведение платит за друзей деньгами, тому «50 баллов» — неправда.
  const cash = page?.friendReward === 'CASH'

  return (
    <Link className="block block--friend" to="/friends">
      <span>{t('home.friend')}</span>
      {/* Условия не пришли — деньги это или баллы, неизвестно: сумму не называем. */}
      {page === undefined ? null : reward > 0 ? (
        <>
          <b className="block__big" data-numeric="">
            +{cash ? format.bahtShort(reward) : format.pointsNumber(reward)}
          </b>
          <span>
            {cash
              ? t('home.friendCash')
              : t('home.friendPoints').replace('{unit}', format.pointsUnit(reward))}
          </span>
        </>
      ) : (
        <span>{t('home.friendShare')}</span>
      )}
      {page?.welcome == null ? null : (
        <span>{t('home.friendHim').replace('{amount}', format.points(page.welcome.amount))}</span>
      )}
    </Link>
  )
}

export function VoucherTile({
  vouchers,
}: {
  vouchers: readonly WalletVoucher[]
}): ReactElement | null {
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
