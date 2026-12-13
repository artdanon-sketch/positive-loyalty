import type { ReactElement } from 'react'
import type { WalletMembership } from '@positive/contracts'
import { Link } from 'react-router-dom'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'

/**
 * Переключатель заведений над картой (вид A+C, 12.12.2026): чип с названием
 * и балансом. На экране всегда одно заведение — баллы каждого тратятся только
 * там (круг 1, В3), и общая сумма гостя путала.
 *
 * Одно заведение — чипа заведения нет: выбирать не из чего. Чип «+ Заведения»
 * есть всегда, когда есть хоть одно: через него вступают в следующее (docs/02, 2.4).
 * У нового гостя без заведений туда же ведёт пустая карта.
 */
export function VenueSwitch({
  memberships,
  selected,
  onSelect,
}: {
  memberships: readonly WalletMembership[]
  selected: string
  onSelect: (tenantId: string) => void
}): ReactElement | null {
  const t = useT()
  const format = useFormat()

  if (memberships.length === 0) {
    return null
  }

  const chips = memberships.length > 1 ? memberships : []

  return (
    <nav className="venue-switch" aria-label={t('card.venues.switch')}>
      {chips.map((membership) => (
        <button
          key={membership.tenantId}
          className="venue-switch__chip"
          type="button"
          aria-pressed={membership.tenantId === selected}
          onClick={() => {
            onSelect(membership.tenantId)
          }}
        >
          <span className="venue-switch__name">{membership.brandName}</span>
          <span className="venue-switch__points" data-numeric="">
            {format.pointsNumber(membership.points)}
          </span>
        </button>
      ))}
      <Link className="venue-switch__chip venue-switch__chip--add" to="/venues">
        {t('venues.add')}
      </Link>
    </nav>
  )
}
