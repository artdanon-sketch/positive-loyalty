import type { AdminGuestRow } from '@positive/contracts'
import type { ReactElement } from 'react'

import { Face } from '../../../shared/face'
import { fill } from '../../../shared/format/fill'
import {
  daysAgo,
  formatBirthday,
  formatMoney,
  formatPoints,
  formatShortDate,
} from '../../../shared/format/format'
import { useT, useTPlural } from '../../../shared/i18n'
import type { GuestFilters } from '../filters'

/**
 * Список гостей: имя, телефон и баллы — то, по чему человека узнают у стойки.
 * Остальное в карточке рядом. Под баллами — то, ради чего список сейчас собран:
 * покупки, траты, день рождения или последний визит.
 */
export function GuestList({
  rows,
  selectedId,
  filters,
  points,
  onOpen,
}: {
  rows: readonly AdminGuestRow[]
  selectedId: string | null
  filters: GuestFilters
  /** В заведении есть баллы. Нет — на их месте визиты. */
  points: boolean
  onOpen: (guestId: string) => void
}): ReactElement {
  const t = useT()
  const tp = useTPlural()

  const about = (row: AdminGuestRow): string => {
    if (filters.birthday !== undefined && row.birthday != null) {
      return formatBirthday(row.birthday)
    }

    if (filters.sort === 'spent') {
      return formatMoney(row.spentTotal)
    }

    if (filters.sort === 'visits') {
      return `${String(row.visitsTotal)} ${tp('guests.visits', row.visitsTotal)}`
    }

    if (row.lastVisitAt === null) {
      return t('guests.noVisits')
    }

    const ago = daysAgo(row.lastVisitAt)

    return ago === 0
      ? t('birthdays.today')
      : ago === 1
        ? t('guests.yesterday')
        : fill(t('guests.wasAt'), { date: formatShortDate(row.lastVisitAt) })
  }

  return (
    <ul className="guest-list">
      {rows.map((row) => (
        <li key={row.membershipId}>
          <button
            className={
              row.guestId === selectedId ? 'guest-list__row guest-list__row--on' : 'guest-list__row'
            }
            type="button"
            aria-current={row.guestId === selectedId ? 'true' : undefined}
            onClick={() => {
              onOpen(row.guestId)
            }}
          >
            <Face id={row.guestId} name={row.displayName} />
            <span className="guest-list__who">
              <b>{row.displayName ?? t('guests.noName')}</b>
              <span>{row.phone ?? t('guests.noPhone')}</span>
            </span>
            <span className="guest-list__sum">
              {points ? (
                <b>
                  {formatPoints(row.pointsBalance)}
                  <span className="visually-hidden"> {t('guests.col.points')}</span>
                </b>
              ) : (
                <b>
                  {row.visitsTotal} {tp('guests.visits', row.visitsTotal)}
                </b>
              )}
              <span>{about(row)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
