import { useState } from 'react'
import type { ReactElement } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { DirectoryVenue, VenueVertical, WalletVoucher } from '@positive/contracts'

import { useFormat, useT } from '../../shared/i18n/i18n-context'
import { openExternal } from '../../shared/native/open-external'
import { useGoBack } from '../../shared/navigation/go-back'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { useSession } from '../../shared/session/session-context'
import { fetchWallet } from '../card/card-api'
import { CardError } from '../card/components/card-error'
import { OrderLink } from '../card/components/order-link'
import {
  rememberSelectedVenue,
  useJoinFromList,
  useVenueDirectory,
  WALLET_QUERY_KEY,
} from '../card/hooks'
import { nameInitial, toneStyle, venueTone } from '../card/venue-tone'
import { filterVenues, mapUrl, VERTICAL_LABEL, VERTICALS } from './venue-filter'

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
 *
 * С 16.12.2026 — вкладка нижнего меню (у UDS — «Поиск»): строка поиска, категории по
 * виду заведения (`vertical`, приходит с `detail=1`) и «На карте» у адреса.
 */
export function Page(): ReactElement {
  const t = useT()
  const directory = useVenueDirectory()
  // Подарки гостя — из кошелька: пометка «дарит вам» у заведения, где они действуют.
  // Обычно он уже в кэше карты; нет (открыли список ссылкой) — загрузим один раз.
  // Без своего опроса (staleTime: Infinity): тяжёлый кошелёк опрашивает карта.
  const { authGet, session } = useSession()
  const vouchers =
    useQuery({
      queryKey: WALLET_QUERY_KEY,
      queryFn: () => fetchWallet(authGet),
      enabled: session !== null,
      staleTime: Infinity,
    }).data?.vouchers ?? []

  const [query, setQuery] = useState('')
  const [vertical, setVertical] = useState<VenueVertical | null>(null)
  const items = directory.data?.items ?? []
  // Категории — только те, что есть в списке: пустой фильтр обещал бы заведения, которых нет.
  const present = VERTICALS.filter((v) => items.some((item) => (item.vertical ?? 'OTHER') === v))
  const shown = filterVenues(items, query, vertical)

  return (
    <main className="card screen venues">
      <ScreenHead title={t('venues.title')} />
      <p className="venues__subtitle">{t('venues.subtitle')}</p>

      <input
        className="search"
        type="search"
        value={query}
        placeholder={t('venues.search')}
        aria-label={t('venues.search')}
        onChange={(event) => {
          setQuery(event.target.value)
        }}
      />

      {present.length > 1 ? (
        <div className="chips" role="group" aria-label={t('venues.categories')}>
          <button
            className={`chip${vertical === null ? ' chip--on' : ''}`}
            type="button"
            aria-pressed={vertical === null}
            onClick={() => {
              setVertical(null)
            }}
          >
            {t('venues.category.all')}
          </button>
          {present.map((value) => (
            <button
              key={value}
              className={`chip${vertical === value ? ' chip--on' : ''}`}
              type="button"
              aria-pressed={vertical === value}
              onClick={() => {
                setVertical(value)
              }}
            >
              {t(VERTICAL_LABEL[value])}
            </button>
          ))}
        </div>
      ) : null}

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
      ) : items.length === 0 ? (
        <section className="card__state">
          <h2 className="card__stateTitle">{t('venues.empty.title')}</h2>
          <p className="card__stateHint">{t('venues.empty.text')}</p>
        </section>
      ) : shown.length === 0 ? (
        <p className="card__stateHint">{t('venues.nothingFound')}</p>
      ) : (
        <ul className="venues__list">
          {shown.map((venue) => (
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
  const goBack = useGoBack()
  const join = useJoinFromList()
  const titleId = `venue-tile-${venue.tenantId}`

  const openCard = (): void => {
    rememberSelectedVenue(venue.tenantId)
    // Назад, а не новый переход: иначе «назад» с карты вернул бы в «Заведения».
    goBack()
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

      {venue.address === null ? null : (
        <p className="venue-tile__address">
          {venue.address}{' '}
          <button
            className="venue-tile__map"
            type="button"
            onClick={() => {
              void openExternal(mapUrl(venue))
            }}
          >
            {t('venues.onMap')}
          </button>
        </p>
      )}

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

      {venue.orderUrl ? (
        <OrderLink venueId={venue.joined ? venue.tenantId : null} url={venue.orderUrl} />
      ) : null}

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
