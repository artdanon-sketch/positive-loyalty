import type { ReactElement } from 'react'
import type { WalletMembership } from '@positive/contracts'
import { Link } from 'react-router-dom'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { nameInitial, toneStyle, venueTone } from '../venue-tone'
import { ExpiryNote } from './expiry-note'
import { OrderLink } from './order-link'

/**
 * Большая карта заведения (вид A+C, 12.12.2026): логотип-буква, статус,
 * монета, баланс «N баллов» и что он значит в деньгах, дорога к следующему
 * статусу.
 *
 * ПРОГРЕСС — СЛОВАМИ, А НЕ ПОЛОСКОЙ (как было в строке заведения, docs/11, У3).
 * На макете полоска с процентом, но сервер отдаёт только «сколько осталось»:
 * ни порога, ни пройденного. А условия статуса — «любое из»: оборот или
 * визиты; полоска показала бы одно и соврала бы про второе.
 */
export function VenueCard({ membership }: { membership: WalletMembership }): ReactElement {
  const t = useT()
  const format = useFormat()
  const { tier, nextTier } = membership
  const initial = nameInitial(membership.brandName)
  const titleId = `venue-card-${membership.tenantId}`

  const ways =
    nextTier === null
      ? []
      : [
          nextTier.spentLeft === null
            ? null
            : t('card.tier.spentLeft').replace('{amount}', format.bahtShort(nextTier.spentLeft)),
          nextTier.visitsLeft === null
            ? null
            : t('card.tier.visitsLeft').replace('{n}', String(nextTier.visitsLeft)),
        ].filter((way): way is string => way !== null)

  return (
    <section
      className="venue-card"
      style={toneStyle(venueTone(membership.tenantId))}
      aria-labelledby={titleId}
    >
      <div className="venue-card__top">
        <span className="venue-card__logo" aria-hidden="true">
          {initial}
        </span>
        <h2 className="venue-card__name" id={titleId}>
          {membership.brandName}
        </h2>
        {tier === null ? null : <span className="venue-card__tier">★ {tier.name}</span>}
      </div>

      <span className="venue-card__coin" aria-hidden="true">
        {initial}
      </span>

      <p className="venue-card__balance" aria-live="polite">
        <b className="venue-card__points" data-numeric="">
          {format.pointsNumber(membership.points)}
        </b>{' '}
        <span className="venue-card__unit">{format.pointsUnit(membership.points)}</span>
      </p>
      <p className="venue-card__worth">
        {t('hero.worth')
          .replace('{amount}', format.bahtShort(membership.points))
          .replace('{venue}', membership.brandName)}
      </p>

      {/* Обещанные приветственные — пока их не начислили (владелец 15.12.2026). Тексты — те же, что в «Заведениях». */}
      {membership.welcomePending ? (
        <p className="venue-card__welcome">
          🎁{' '}
          {t(
            membership.welcomePending.trigger === 'ON_JOIN'
              ? 'venues.welcome.visit'
              : 'venues.welcome.purchase',
          ).replace('{amount}', format.bahtShort(membership.welcomePending.amount))}
        </p>
      ) : null}

      {nextTier === null || ways.length === 0 ? null : (
        <p className="venue-card__next">
          {t('card.tier.next')
            .replace('{name}', nextTier.name)
            .replace('{ways}', ways.join(` ${t('card.tier.or')} `))}
        </p>
      )}

      <p className="venue-card__meta">
        <span>
          {membership.visitsTotal > 0
            ? t('card.venues.visitsN').replace('{n}', String(membership.visitsTotal))
            : t('card.venues.firstVisit')}
        </span>
        <ExpiryNote membership={membership} />
        {membership.isControlGroup ? (
          <span className="venue-card__badge">{t('card.venues.control')}</span>
        ) : null}
      </p>

      {/* Сайт заведения — если оно его задало (`?detail=1`; у API старше карты поля нет). */}
      {membership.orderUrl ? (
        <OrderLink venueId={membership.tenantId} url={membership.orderUrl} />
      ) : null}
    </section>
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
