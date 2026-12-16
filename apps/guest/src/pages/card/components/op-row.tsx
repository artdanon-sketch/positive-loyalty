import type { ReactElement } from 'react'
import type { GuestHistoryEntry } from '@positive/contracts'

import { useFormat, useLocale, useT } from '../../../shared/i18n/i18n-context'
import { historyLabel, historyTone, signedPoints } from '../history-labels'
import { VenueLogo } from './venue-logo'

/**
 * Строка операции: логотип заведения, подпись по смыслу и баллы со знаком.
 * «История операций» показывает сумму чека (день — заголовком над строками),
 * «Друзья → История» — дату: там строки не разбиты по дням.
 */
export function OpRow({
  entry,
  detail = 'amount',
}: {
  entry: GuestHistoryEntry
  detail?: 'amount' | 'date'
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const locale = useLocale()
  const extra =
    detail === 'date'
      ? ` · ${format.date(entry.at)}`
      : entry.basisAmount === null
        ? ''
        : ` · ${format.baht(entry.basisAmount)}`

  return (
    <li className="op">
      <VenueLogo tenantId={entry.tenantId} name={entry.venue} />
      <span className="op__main">
        <b className="op__venue">{entry.venue}</b>
        <span className="op__label">{`${historyLabel(entry, t)}${extra}`}</span>
      </span>
      <b className={`op__points history__points--${historyTone(entry)}`} data-numeric="">
        {signedPoints(entry.points, locale)}
      </b>
    </li>
  )
}
