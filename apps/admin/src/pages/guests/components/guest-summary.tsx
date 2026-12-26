import type { ReactElement } from 'react'
import type { AdminGuestCard } from '@positive/contracts'

import { Face } from '../../../shared/face'
import { fill } from '../../../shared/format/fill'
import { formatDate, formatMoney, formatPoints } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'

/**
 * Шапка карточки: кто это для заведения и четыре цифры.
 *
 * Контрольная группа объясняется словами прямо здесь: иначе владелец увидит
 * у постоянного гостя ноль баллов и решит, что касса сломалась.
 */
export function GuestSummary({
  card,
  points,
}: {
  card: AdminGuestCard
  /** В заведении есть баллы. Нет — нет и чеков: из цифр остаются визиты. */
  points: boolean
}): ReactElement {
  const t = useT()

  return (
    <>
      <header className="profile__who">
        <Face id={card.guestId} name={card.displayName} size="lg" />
        <div className="profile__id">
          <h2 className="profile__name" id="guest-card-title">
            {card.displayName ?? t('guests.noName')}
          </h2>
          <p>
            {card.phone ?? t('guestCard.noPhone')}
            {card.firstVisitAt === null
              ? null
              : `, ${fill(t('guestCard.sinceDate'), { date: formatDate(card.firstVisitAt) })}`}
          </p>
        </div>
        <div className="profile__chips">
          {card.tier === null || !points ? null : (
            <span className="chip chip--good">
              {card.tier.manual
                ? fill(t('guestCard.tier.manual'), { name: card.tier.name })
                : card.tier.name}
            </span>
          )}
          <span className="chip chip--neutral">
            {t(card.mode === 'TOURIST' ? 'guests.mode.tourist' : 'guests.mode.resident')}
          </span>
          {card.isControlGroup && points ? (
            <span className="chip chip--muted">{t('guests.controlGroup')}</span>
          ) : null}
        </div>
      </header>

      {card.isControlGroup && points ? (
        <p className="profile__hint">{t('guestCard.controlGroupHint')}</p>
      ) : null}

      <dl className="profile__numbers">
        {points ? (
          <div>
            <dt>{t('guestCard.tile.points')}</dt>
            <dd>{formatPoints(card.pointsBalance)}</dd>
          </div>
        ) : null}
        <div>
          <dt>{t('guestCard.tile.visits')}</dt>
          <dd>{card.visitsTotal}</dd>
        </div>
        {points ? (
          <>
            <div>
              <dt>{t('guestCard.tile.spent')}</dt>
              <dd>{formatMoney(card.spentTotal)}</dd>
            </div>
            <div>
              <dt>{t('guestCard.tile.average')}</dt>
              <dd>{card.averageCheck === null ? '—' : formatMoney(card.averageCheck)}</dd>
            </div>
          </>
        ) : null}
      </dl>
    </>
  )
}
