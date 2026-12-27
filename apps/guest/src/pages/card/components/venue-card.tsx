import type { CSSProperties, ReactElement } from 'react'
import type { VenuePage, WalletMembership } from '@positive/contracts'
import { Link } from 'react-router-dom'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { BrandGlyph } from '../../../shared/brand-glyph'
import { toneStyle, venueTitleId } from '../venue-tone'
import { useCardCode } from '../hooks'
import { CodeSheet } from './code-sheet'
import { ExpiryNote } from './expiry-note'

/**
 * Баллы и кнопка «Показать код на кассе» (вид «Витрина», владелец 25.12.2026). Сам код и
 * «Коплю / Трачу» — на листе по кнопке (владелец 26.12.2026, `code-sheet.tsx`).
 */
export function VenueCard({
  membership,
  terms,
  titled,
  sharedWith,
  withPoints = true,
}: {
  membership: WalletMembership
  /** Ставки гостя с сервера; undefined — ещё не пришли, обещать нечего. */
  terms: VenuePage | undefined
  /** Название показать на листе: в шапке и чипе его нет. */
  titled: boolean
  /** С кем ещё общие баллы («Thainuki»); null — баллы только этого заведения. */
  sharedWith: string | null
  /** false — баллов в заведении нет, есть карточка посещений: баланса не показываем. */
  withPoints?: boolean
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const { welcomePending } = membership
  const points = format.pointsNumber(membership.points)
  // Код — заранее: лист открывается у стойки, и ждать его там некогда. Он же остаётся на экране
  // «Нет связи» (`last-card.ts`).
  useCardCode(true)

  return (
    <section className="pay" aria-labelledby={venueTitleId(membership.tenantId)}>
      <h2
        className={titled ? 'pay__name' : 'visually-hidden'}
        id={venueTitleId(membership.tenantId)}
      >
        {membership.brandName}
      </h2>

      {withPoints ? (
        <div className="pay__sides">
          <Link className="pay__history" to="/history" aria-label={t('card.openHistory')}>
            <span className="pay__label">{t('card.points')}</span>
            <b
              className="pay__points"
              style={{ '--len': points.length } as CSSProperties}
              data-numeric=""
              aria-live="polite"
            >
              {points}
            </b>
            <span className="pay__label">
              {sharedWith === null
                ? t('card.worth').replace('{amount}', format.bahtShort(membership.points))
                : t('card.shared').replace('{venues}', sharedWith)}
            </span>
          </Link>
          {/* Заведение баллами не принимает — тратить нечего. */}
          {terms?.redeemRate === 0 ? null : <HowLink />}
        </div>
      ) : null}

      <CodeSheet venueId={membership.tenantId} withPoints={withPoints} />

      {/* Обещанные приветственные — пока их не начислили (владелец 15.12.2026). */}
      {withPoints && welcomePending ? (
        <p className="pay__welcome">
          🎁{' '}
          {t(
            welcomePending.trigger === 'ON_JOIN'
              ? 'venues.welcome.visit'
              : 'venues.welcome.purchase',
          ).replace('{amount}', format.bahtShort(welcomePending.amount))}
        </p>
      ) : null}

      {!withPoints || (membership.expiring === null && !membership.isControlGroup) ? null : (
        <p className="pay__meta">
          <ExpiryNote membership={membership} />
          {membership.isControlGroup ? (
            <span className="venue-card__badge">{t('card.venues.control')}</span>
          ) : null}
        </p>
      )}
    </section>
  )
}

/** «Как потратить ›» — на главной и у общей суммы в «Моих картах». */
export function HowLink({ onOpen }: { onOpen?: () => void }): ReactElement {
  const t = useT()

  return (
    <Link className="how-link" to="/spend" onClick={onOpen}>
      {t('spend.how')}
      <span aria-hidden="true">›</span>
    </Link>
  )
}

/** «5% возвращаем · до 50% чека баллами» — в «Моём статусе». */
export function Rates({ page }: { page: VenuePage }): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const discount = page.mode === 'DISCOUNT'

  if (page.earnRate === 0 && page.redeemRate === 0) {
    return null
  }

  return (
    <p className="rates">
      {page.earnRate === 0 ? null : (
        <span>
          <b data-numeric="">{format.percent(page.earnRate)}%</b>{' '}
          {t(discount ? 'rates.discount' : 'rates.back')}
        </span>
      )}
      {page.redeemRate === 0 ? null : (
        <span>
          <b data-numeric="">{t('rates.upTo').replace('{n}', format.percent(page.redeemRate))}</b>{' '}
          {t('rates.pay')}
        </span>
      )}
    </p>
  )
}

/**
 * Карта нового гостя: заведений ещё нет. Показать код — и первые баллы придут;
 * или выбрать заведение из списка и вступить, не дожидаясь кассы.
 */
export function EmptyVenueCard(): ReactElement {
  const t = useT()

  return (
    <section className="venue-card" style={toneStyle(0)} aria-labelledby="venue-card-empty">
      <div className="venue-card__top">
        <span className="venue-card__logo venue-card__logo--brand" aria-hidden="true" />
        <h2 className="venue-card__name" id="venue-card-empty">
          {t('hero.emptyTitle')}
        </h2>
      </div>
      <span className="venue-card__coin" aria-hidden="true">
        <BrandGlyph />
      </span>
      <p className="venue-card__emptyTitle">{t('card.empty.title')}</p>
      <p className="venue-card__worth">{t('card.empty.text')}</p>
      <Link className="venue-card__choose" to="/venues">
        {t('card.empty.choose')}
      </Link>
    </section>
  )
}
