import type { OverviewTotals } from '@positive/contracts'
import type { ReactElement } from 'react'

import { fill } from '../../../shared/format/fill'
import { formatMoney, formatPoints } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'

/**
 * Шесть чисел периода. docs/02, раздел 5.1.4.
 *
 * «ПОКУПКИ ПО КАРТАМ», А НЕ «ВЫРУЧКА»: сюда попадают только чеки с картой гостя, и слово
 * «выручка» обещало бы кассу целиком.
 */
export function OverviewFacts({ totals }: { totals: OverviewTotals }): ReactElement {
  const t = useT()
  const { receipts, purchases } = totals

  const facts: ReadonlyArray<readonly [string, string, string | null]> = [
    [
      t('overview.fact.guests'),
      String(totals.guests),
      receipts === 0
        ? t('overview.fact.guestsHint')
        : fill(t('overview.fact.receipts'), {
            n: receipts,
            // До бата: копейки среднего здесь только шумят.
            // Неразрывный пробел: «฿» не уходит на строку один.
            average: formatMoney(Math.floor(purchases / receipts / 100) * 100).replace(
              / /g,
              '\u00a0',
            ),
          }),
    ],
    [t('overview.fact.purchases'), formatMoney(purchases), t('overview.fact.purchasesHint')],
    [t('overview.fact.new'), String(totals.newGuests), t('overview.fact.newHint')],
    [t('overview.fact.returned'), String(totals.returned), t('overview.fact.returnedHint')],
    [t('overview.fact.earned'), formatPoints(totals.pointsEarned), null],
    [
      t('overview.fact.spent'),
      formatPoints(totals.pointsSpent),
      totals.pointsSpent === 0
        ? null
        : fill(t('overview.fact.spentHint'), { amount: formatMoney(totals.pointsSpent) }),
    ],
  ]

  return (
    <dl className="facts">
      {facts.map(([label, value, hint]) => (
        <div className="facts__item" key={label}>
          <dt>{label}</dt>
          <dd>
            <b>{value}</b>
            {hint === null ? null : <span>{hint}</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** Баллы на руках — обещанная скидка: рядом с числом сразу его смысл. */
export function PointsHeld({ points }: { points: number }): ReactElement {
  const t = useT()

  return (
    <p className="held">
      <b>{formatPoints(points)}</b> {t('overview.held')}
    </p>
  )
}
