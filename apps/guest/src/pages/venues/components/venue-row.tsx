import { useEffect } from 'react'
import type { ReactElement } from 'react'
import type { ListedVenue, WalletVoucher } from '@positive/contracts'

import { useFormat, useLocale, useT } from '../../../shared/i18n/i18n-context'
import { TagIcon } from '../../../shared/icons'
import { useSheet } from '../../../shared/sheet/use-sheet'
import { OrderLink } from '../../card/components/order-link'
import { useJoinFromList } from '../../card/hooks'
import { visitsRule } from '../../../shared/venue/visits'
import { distanceText, offerTitle, venueRateText } from '../venue-filter'
import { KIND_LABEL, kindOf } from '../venue-kind'

import { JoinSheet } from './join-sheet'
import { KindIcon } from './kind-icon'
import { VenueThumb } from './venue-thumb'

/**
 * Заведение одной строкой. Владелец 16.12.2026: «в такие огромные блоки без фоток без
 * обозначении категорий не красиво». Нажимается вся карточка: своё — открывает карту, новое —
 * условия и «Вступить». «Заказать» — отдельной кнопкой поверх.
 */
export function VenueRow({
  venue,
  gifts,
  meters,
  shared,
  onCard,
}: {
  venue: ListedVenue
  gifts: readonly WalletVoucher[]
  meters: number | null
  /** Баллы здесь общие с другим заведением гостя. */
  shared: boolean
  /** Открыть карту этого заведения. */
  onCard: () => void
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const locale = useLocale()
  const mine = venue.points !== null
  const titleId = `place-${venue.tenantId}`
  const { open: sheetOpen, show, close, trigger } = useSheet(`join:${venue.tenantId}`)
  // Запрос живёт в строке, а не в листе: гость закрыл лист, пока вступал, — он всё равно
  // участник, и карта всё равно откроется.
  const join = useJoinFromList()
  const joined = join.isSuccess

  // Сначала закрыть лист (он — шаг в истории), потом уйти на карту: иначе «назад» с неё
  // возвращало бы сюда.
  useEffect(() => {
    if (joined && sheetOpen) {
      close()
    } else if (joined) {
      onCard()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- только вступление и закрытие листа
  }, [joined, sheetOpen])

  const open = mine ? onCard : show

  return (
    <section className="place" aria-labelledby={titleId}>
      <VenueThumb distance={meters === null ? null : distanceText(meters, locale)} venue={venue} />
      <div className="place__text">
        <h3 className="place__title">
          <button ref={trigger} className="place__open" id={titleId} type="button" onClick={open}>
            {venue.brandName}
          </button>
          {mine ? <span className="place__mine">✓ {t('venues.mine.mark')}</span> : null}
        </h3>
        <p className="place__kind">
          <KindIcon kind={kindOf(venue)} />
          <span>
            {t(KIND_LABEL[kindOf(venue)])}
            {venue.rating === null ? null : (
              <>
                {' '}
                <b className="place__star">★ {format.decimal(venue.rating.average)}</b>
              </>
            )}
          </span>
        </p>
        <PerkLine venue={venue} />
      </div>
      <div className="place__side">
        {mine && venue.points !== null && venue.points > 0 ? (
          <b className="place__points">
            {format.points(venue.points)}
            {shared ? <small className="place__shared">{t('venues.shared')}</small> : null}
          </b>
        ) : null}
        {!mine ? (
          <button
            aria-label={`${t('venues.join')}: ${venue.brandName}`}
            className="place__join"
            disabled={join.isPending}
            type="button"
            onClick={open}
          >
            {t('venues.join')}
          </button>
        ) : venue.orderUrl === null ? null : (
          <OrderLink
            about={venue.brandName}
            label={t('venues.order')}
            name={venue.brandName}
            small
            url={venue.orderUrl}
            venueId={venue.tenantId}
          />
        )}
      </div>
      {venue.offer === null && gifts.length === 0 ? null : (
        <div className="place__extra">
          {venue.offer === null ? null : (
            <p className="place__offer">
              <TagIcon />
              <span>
                {offerTitle(venue.offer.title, locale)}
                {venue.offer.until === null
                  ? null
                  : ` · ${t('venues.offer.until').replace('{time}', venue.offer.until)}`}
              </span>
            </p>
          )}
          {gifts[0] === undefined ? null : (
            <p className="place__gift">
              <span aria-hidden="true">🎁 </span>
              {t('venues.gift').replace('{title}', gifts[0].title ?? t('card.vouchers.noTitle'))}
              {gifts.length > 1
                ? ` · ${t('voucherTile.more').replace('{n}', String(gifts.length - 1))}`
                : ''}
            </p>
          )}
        </div>
      )}
      {sheetOpen && !mine ? <JoinSheet join={join} venue={venue} onClose={close} /> : null}
    </section>
  )
}

/** Одна строка выгоды: «฿50 за первую покупку · 5% баллами». Ставки нет — строки нет. */
function PerkLine({ venue }: { venue: ListedVenue }): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const mine = venue.points !== null

  if (mine || venue.welcome === null) {
    const text =
      venue.earnRate > 0 ? venueRateText(venue, t, format.percent) : visitsRule(venue.visits, t)
    return text === null ? null : <p className="place__perk">{text}</p>
  }

  const welcome = t(
    venue.welcome.trigger === 'ON_JOIN' ? 'venues.perk.visit' : 'venues.perk.purchase',
  ).replace('{amount}', format.bahtShort(venue.welcome.amount))
  const rate = t(
    venue.mode === 'DISCOUNT' ? 'venues.perk.discount' : 'venues.perk.cashback',
  ).replace('{rate}', format.percent(venue.earnRate))

  return <p className="place__perk">{venue.earnRate > 0 ? `${welcome} · ${rate}` : welcome}</p>
}
