import type { CSSProperties, ReactElement } from 'react'
import {
  CARD_INK,
  inkOn,
  type PointsIntent,
  type VenuePage,
  type WalletMembership,
} from '@positive/contracts'
import { Link } from 'react-router-dom'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { toneStyle, venueTitleId, venueTone } from '../venue-tone'
import { CodeOnCard } from './code-sheet'
import { ExpiryNote } from './expiry-note'
import { PointsChoice } from './points-choice'

/**
 * Карта заведения (макет 3, владелец 16.12.2026): слева баллы и статус, справа код для кассы,
 * ниже — сколько возвращают и какую долю чека можно оплатить баллами.
 *
 * КОД СРАЗУ НА КАРТЕ, без нажатия: гость открывает её у стойки ради него.
 *
 * СТАВКИ — С СЕРВЕРА, посчитанные для статуса гостя тем же кодом, что у кассы. Не пришли —
 * строки нет: обещать процент наугад нельзя.
 */
export function VenueCard({
  membership,
  page,
  sharedWith,
  intent,
}: {
  membership: WalletMembership
  page: VenuePage | undefined
  /** Заведения с общими баллами («Kefir, Thainuki»); null — баллы только этого. */
  sharedWith: string | null
  /** «Коплю / Трачу»: null — не выбирал, undefined — сервер старше карты, кнопок нет. */
  intent: PointsIntent | null | undefined
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const { tier, welcomePending } = membership
  const points = format.pointsNumber(membership.points)

  return (
    <section
      className="venue-card venue-card--code"
      style={cardTone(membership.tenantId, page)}
      data-ink={page?.brand.color == null ? undefined : inkOn(page.brand.color, CARD_INK)}
      data-brand={page?.brand.color == null ? undefined : ''}
      aria-labelledby={venueTitleId(membership.tenantId)}
    >
      <div className="venue-card__sides">
        <div className="venue-card__left">
          <Link className="venue-card__history" to="/history" aria-label={t('card.openHistory')}>
            <span className="venue-card__label">{t('card.points')}</span>
            <b
              className="venue-card__points"
              style={{ '--len': points.length } as CSSProperties}
              data-numeric=""
              aria-live="polite"
            >
              {points}
            </b>
            <span className="venue-card__label">
              {t('card.worth').replace('{amount}', format.bahtShort(membership.points))}
            </span>
          </Link>
          {/* Владелец 18.12.2026: «хочется тыкнуть на карту и увидеть либо историю, либо условия начисления баллов и
              статус» — строка видна и без уровней: «Мой статус» показывает ставки заведения. */}
          <Link className="venue-card__status" to="/status">
            <span>{tier === null ? t('card.terms') : `★ ${tier.name}`}</span>
            <span aria-hidden="true">›</span>
          </Link>
        </div>
        <CodeOnCard />
      </div>

      {/* Заведение баллами не принимает — выбирать нечего. */}
      {intent === undefined || page?.redeemRate === 0 ? null : (
        <PointsChoice
          intent={intent}
          earns={page?.mode !== 'DISCOUNT' && !membership.isControlGroup}
        />
      )}

      {sharedWith === null ? null : (
        <p className="venue-card__shared">{t('card.shared').replace('{venues}', sharedWith)}</p>
      )}

      {page === undefined ? null : <Rates page={page} />}

      {/* Обещанные приветственные — пока их не начислили (владелец 15.12.2026). */}
      {welcomePending ? (
        <p className="venue-card__welcome">
          🎁{' '}
          {t(
            welcomePending.trigger === 'ON_JOIN'
              ? 'venues.welcome.visit'
              : 'venues.welcome.purchase',
          ).replace('{amount}', format.bahtShort(welcomePending.amount))}
        </p>
      ) : null}

      {membership.expiring === null && !membership.isControlGroup ? null : (
        <p className="venue-card__meta">
          <ExpiryNote membership={membership} />
          {membership.isControlGroup ? (
            <span className="venue-card__badge">{t('card.venues.control')}</span>
          ) : null}
        </p>
      )}
    </section>
  )
}

/** Свой цвет заведения — он же у карты; нет — тон из палитры. */
const cardTone = (tenantId: string, page: VenuePage | undefined): CSSProperties => ({
  ...toneStyle(venueTone(tenantId)),
  ...(page?.brand.color == null ? {} : { '--brand': page.brand.color }),
})

/** «5% возвращаем · до 50% чека баллами» — на карте и в «Моём статусе». */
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
        <span className="venue-card__logo" aria-hidden="true">
          P
        </span>
        <h2 className="venue-card__name" id="venue-card-empty">
          {t('hero.emptyTitle')}
        </h2>
      </div>
      <span className="venue-card__coin" aria-hidden="true">
        P
      </span>
      <p className="venue-card__emptyTitle">{t('card.empty.title')}</p>
      <p className="venue-card__worth">{t('card.empty.text')}</p>
      <Link className="venue-card__choose" to="/venues">
        {t('card.empty.choose')}
      </Link>
    </section>
  )
}
