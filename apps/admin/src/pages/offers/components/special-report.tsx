import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'
import { offerTitle, specialBaht, specialOfferTexts, specialReward } from '@positive/contracts'
import type { AdminOfferCard } from '@positive/contracts'

import { fill } from '../../../shared/format/fill'
import { useLocale, useT } from '../../../shared/i18n'

/**
 * Отчёт спецпредложения: выдано, использовано, сгорело, отдали и выручка этих чеков. Если
 * скидка действует в другом своём заведении — сколько гостей туда перешло и сколько они там
 * оставили: ради этого его и заводят.
 */
export function SpecialReport({ offer }: { offer: AdminOfferCard }): ReactElement | null {
  const t = useT()
  const lang = useLocale() === 'ru' ? 'ru' : 'en'
  const { report, flow, rules } = offer
  const reward = specialReward(rules?.reward)
  const baht = (minor: number | null | undefined): string => specialBaht(minor ?? 0, lang)

  if (report === undefined || reward === null) {
    return null
  }
  const cells: ReadonlyArray<readonly [string, string | number]> = [
    [t('offers.stat.issued'), offer.issued],
    [t('offers.stat.redeemed'), offer.redeemed],
    [t('special.stat.expired'), report.expired],
    [t('special.stat.given'), baht(report.given)],
    [t('special.stat.revenue'), baht(report.revenue)],
  ]

  return (
    <>
      <p className="special-flow">
        {fill(t('special.card.terms'), {
          gift: offerTitle(specialOfferTexts('', reward), lang) ?? '',
          paid: baht(rules?.limits.minCheck),
          days: reward.validityDays,
        })}
        {reward.use.minCheck == null
          ? null
          : fill(t('special.card.min'), { min: baht(reward.use.minCheck) })}
      </p>
      {flow === undefined ? null : (
        <p className="special-route">
          {fill(t('special.flow'), { from: flow.buyIn, to: flow.validIn })}
        </p>
      )}
      <dl className="offer-card__stats special-stats">
        {cells.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {report.crossed === null || flow === undefined ? null : (
        <p className="special-crossed">
          {fill(t('special.crossed'), {
            venue: flow.validIn,
            guests: report.crossed.guests,
            newcomers: report.crossed.newcomers,
            spent: baht(report.crossed.spent),
          })}
        </p>
      )}
    </>
  )
}

/** «Сделать похожее»: условия готового — в новый черновик. */
export function LikeThis({ offer }: { offer: AdminOfferCard }): ReactElement {
  const t = useT()

  return (
    <Link className="button" to="/offers/special" state={{ like: offer }}>
      {t('special.like')}
    </Link>
  )
}
