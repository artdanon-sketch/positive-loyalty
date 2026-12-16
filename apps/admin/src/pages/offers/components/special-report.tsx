import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'
import type { AdminOfferCard } from '@positive/contracts'

import { fill } from '../../../shared/format/fill'
import { formatBaht } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'

/**
 * Отчёт спецпредложения: выдано, использовано, сгорело, отдали и выручка этих чеков. Если
 * скидка действует в другом своём заведении — сколько гостей туда перешло и сколько они там
 * оставили: ради этого его и заводят.
 */
export function SpecialReport({ offer }: { offer: AdminOfferCard }): ReactElement | null {
  const t = useT()
  const { report, flow } = offer

  if (report === undefined) {
    return null
  }
  const cells: ReadonlyArray<readonly [string, string | number]> = [
    [t('offers.stat.issued'), offer.issued],
    [t('offers.stat.redeemed'), offer.redeemed],
    [t('special.stat.expired'), report.expired],
    [t('special.stat.given'), formatBaht(report.given)],
    [t('special.stat.revenue'), formatBaht(report.revenue)],
  ]

  return (
    <>
      {flow === undefined ? null : (
        <p className="special-flow">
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
            spent: formatBaht(report.crossed.spent),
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
