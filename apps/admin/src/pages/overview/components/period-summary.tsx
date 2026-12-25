import type { AdminDashboard } from '@positive/contracts'
import type { ReactElement } from 'react'

import { formatMoney, formatPercent } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'

/**
 * Итог выбранного периода над графиком: сколько пришло, изменилось ли это и даёт ли
 * программа рост чека.
 *
 * Мала контрольная группа — инкрементальности нет, и строки о ней нет тоже: рамка
 * без числа выглядит как сломанный экран.
 */
export function PeriodSummary({ data }: { data: AdminDashboard }): ReactElement {
  const t = useT()
  const { guestsViaProgram, incremental } = data

  return (
    <dl className="period-sum" aria-label={t('overview.tiles.label')}>
      <div>
        <dt>{t('overview.tile.guests')}</dt>
        <dd>
          <b>{guestsViaProgram.value}</b>{' '}
          {/* Дельта скрыта, пока сравнивать не с чем: `changePct === null`
              означает нуль в прошлом периоде, а не нулевой рост. */}
          {guestsViaProgram.changePct === null || data.isPartialPeriod ? (
            <span className="period-sum__hint">{t('overview.tile.noComparison')}</span>
          ) : (
            <Delta value={guestsViaProgram.changePct} />
          )}
          <span className="period-sum__hint">
            {t('overview.tile.newGuests')} {guestsViaProgram.newGuests}
          </span>
        </dd>
      </div>

      {incremental === undefined ? null : (
        <div>
          <dt>{t('overview.tile.uplift')}</dt>
          <dd>
            <b>
              {incremental.upliftPct > 0 ? '+' : ''}
              {formatPercent(incremental.upliftPct)}%
            </b>{' '}
            <span className="period-sum__hint">
              {t('overview.tile.upliftHint')} {formatMoney(incremental.programAvgCheck)} /{' '}
              {formatMoney(incremental.controlAvgCheck)}, {t('overview.tile.controlSize')}{' '}
              {incremental.controlSize}
            </span>
          </dd>
        </div>
      )}
    </dl>
  )
}

/** Изменение к прошлому периоду. Рядом с цветом всегда стрелка и знак (docs/04, раздел 2). */
function Delta({ value }: { value: number }): ReactElement {
  const t = useT()
  const isUp = value > 0
  const isFlat = value === 0

  return (
    <span
      className={`delta ${isFlat ? '' : isUp ? 'delta--up' : 'delta--down'}`}
      title={t('overview.tile.vsPrev')}
    >
      {isFlat ? '' : isUp ? '↑ +' : '↓ '}
      {formatPercent(value)}%
    </span>
  )
}
