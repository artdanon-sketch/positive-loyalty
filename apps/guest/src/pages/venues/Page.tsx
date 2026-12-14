import type { ReactElement } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { DirectoryVenue, GuestWallet, WalletVoucher } from '@positive/contracts'
import { Link, useNavigate } from 'react-router-dom'

import { useFormat, useT } from '../../shared/i18n/i18n-context'
import { CardError } from '../card/components/card-error'
import { OrderLink } from '../card/components/order-link'
import {
  rememberSelectedVenue,
  useJoinFromList,
  useVenueDirectory,
  WALLET_QUERY_KEY,
} from '../card/hooks'
import { nameInitial, toneStyle, venueTone } from '../card/venue-tone'

/**
 * «Заведения» — вступить в программу из приложения. docs/02, раздел 2.4.
 *
 * Владелец 14.12.2026: «зашёл в лояльность, но не вижу, как стать пользователем
 * первоначальной скидки в Кефире, ТайНуки, Избе». До этого экрана вступить можно
 * было только по QR на столе или по приглашению друга.
 *
 * В списке — только заведения, сами включившие показ. Карточка в тоне карты
 * заведения (вид A+C): после вступления гость узнаёт её в чипах над картой.
 * Вступил — возвращаемся на карту, и она открыта на этом заведении.
 */
export function Page(): ReactElement {
  const t = useT()
  const directory = useVenueDirectory()
  // Подарки гостя — из кошелька в кэше карты: пометка «дарит вам» у заведения, где
  // они действуют. Только чтение кэша — список не опрашивает тяжёлый кошелёк сам;
  // кэша нет (открыли список ссылкой) — список без пометок, а не ошибка.
  const vouchers =
    useQuery<GuestWallet>({ queryKey: WALLET_QUERY_KEY, enabled: false }).data?.vouchers ?? []

  return (
    <main className="card venues">
      <header className="venues__head">
        <Link className="venues__back" to="/">
          {t('venues.back')}
        </Link>
        <h1 className="venues__title">{t('venues.title')}</h1>
        <p className="venues__subtitle">{t('venues.subtitle')}</p>
      </header>

      {directory.isPending ? (
        <p className="card__stateHint" role="status">
          {t('venues.loading')}
        </p>
      ) : directory.isError ? (
        <CardError
          message={directory.error.message}
          onRetry={() => {
            void directory.refetch()
          }}
        />
      ) : directory.data.items.length === 0 ? (
        <section className="card__state">
          <h2 className="card__stateTitle">{t('venues.empty.title')}</h2>
          <p className="card__stateHint">{t('venues.empty.text')}</p>
        </section>
      ) : (
        <ul className="venues__list">
          {directory.data.items.map((venue) => (
            <li key={venue.tenantId}>
              <VenueTile
                venue={venue}
                gifts={vouchers.filter((voucher) => voucher.tenantId === venue.tenantId)}
              />
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}

function VenueTile({
  venue,
  gifts,
}: {
  venue: DirectoryVenue
  gifts: readonly WalletVoucher[]
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const navigate = useNavigate()
  const join = useJoinFromList()
  const titleId = `venue-tile-${venue.tenantId}`

  const openCard = (): void => {
    rememberSelectedVenue(venue.tenantId)
    void navigate('/')
  }

  const rate = t(
    venue.mode === 'DISCOUNT' ? 'venues.rate.discount' : 'venues.rate.cashback',
  ).replace('{rate}', format.percent(venue.earnRate))

  return (
    <section
      className="venue-card venue-tile"
      style={toneStyle(venueTone(venue.tenantId))}
      aria-labelledby={titleId}
    >
      <div className="venue-card__top">
        <span className="venue-card__logo" aria-hidden="true">
          {nameInitial(venue.brandName)}
        </span>
        <h2 className="venue-card__name" id={titleId}>
          {venue.brandName}
        </h2>
        {venue.joined ? <span className="venue-card__tier">{t('venues.member')}</span> : null}
      </div>

      {venue.address === null ? null : <p className="venue-tile__address">{venue.address}</p>}

      {gifts[0] === undefined ? null : (
        <p className="venue-tile__gift">
          <span aria-hidden="true">🎁 </span>
          {t('venues.gift').replace('{title}', gifts[0].title ?? t('card.vouchers.noTitle'))}
          {gifts.length > 1
            ? ` · ${t('voucherTile.more').replace('{n}', String(gifts.length - 1))}`
            : ''}
        </p>
      )}

      {venue.welcome === null ? null : (
        <p className="venue-tile__welcome">
          {t(
            venue.welcome.trigger === 'ON_JOIN'
              ? 'venues.welcome.visit'
              : 'venues.welcome.purchase',
          ).replace('{amount}', format.bahtShort(venue.welcome.amount))}
        </p>
      )}
      <p className="venue-tile__rate">{rate}</p>

      {join.isError ? (
        <p className="venue-tile__error" role="alert">
          {join.error.message}
        </p>
      ) : null}

      {venue.orderUrl ? <OrderLink url={venue.orderUrl} /> : null}

      {venue.joined ? (
        <button className="venue-tile__action" type="button" onClick={openCard}>
          {t('venues.open')}
        </button>
      ) : (
        <>
          <p className="venue-tile__consent">{t('venues.consent')}</p>
          <button
            className="venue-tile__action"
            type="button"
            disabled={join.isPending}
            onClick={() => {
              join.mutate(venue.tenantId, { onSuccess: openCard })
            }}
          >
            {join.isPending ? t('venues.joining') : t('venues.join')}
          </button>
        </>
      )}
    </section>
  )
}
