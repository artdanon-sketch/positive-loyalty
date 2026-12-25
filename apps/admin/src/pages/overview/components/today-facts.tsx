import type { AdminToday } from '@positive/contracts'
import type { ReactElement } from 'react'

import { fill } from '../../../shared/format/fill'
import { formatMoney, formatPoints } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'

/**
 * Четыре числа дня одной строкой. docs/02, раздел 5.1.2.
 *
 * Баллы на руках — обязательство заведения, и подпись задана ТЗ дословно: она
 * превращает непонятную цифру в понятный смысл. Сводка за период не пришла —
 * числа нет, остальные три на месте.
 */
export function TodayFacts({
  today,
  liability,
}: {
  today: AdminToday
  liability: number | undefined
}): ReactElement {
  const t = useT()

  return (
    <dl className="facts">
      <div className="facts__item">
        <dt>{t('today.revenue')}</dt>
        <dd>
          <b>{formatMoney(today.revenue)}</b>
          <span>
            {fill(t('today.purchases'), { n: today.purchases })}
            {today.avgCheck === null
              ? null
              : `, ${fill(t('today.avgCheck'), { amount: formatMoney(today.avgCheck) })}`}
          </span>
        </dd>
      </div>
      <div className="facts__item">
        <dt>{t('today.points')}</dt>
        <dd>
          <b>{formatPoints(today.pointsEarned)}</b>
          {today.voided === 0 ? null : <span>{fill(t('today.voided'), { n: today.voided })}</span>}
        </dd>
      </div>
      <div className="facts__item">
        <dt>{t('today.redeemed')}</dt>
        <dd>
          <b>{formatPoints(today.pointsRedeemed)}</b>
        </dd>
      </div>
      {liability === undefined ? null : (
        <div className="facts__item">
          <dt>{t('overview.tile.liability')}</dt>
          <dd>
            <b>{formatMoney(liability)}</b>
            <span>{t('overview.tile.liabilityHint')}</span>
          </dd>
        </div>
      )}
    </dl>
  )
}
