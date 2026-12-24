import type { ReactElement } from 'react'
import type { WalletMembership } from '@positive/contracts'
import { Link } from 'react-router-dom'

import { useT } from '../../../shared/i18n/i18n-context'
import { useVenueBrands } from '../use-venue-brands'
import { VenueLogo } from './venue-logo'

/**
 * Переключатель заведений в шапке главной: чипы одной строкой, листаются пальцем.
 * На экране всегда одно заведение — баллы каждого тратятся только там (круг 1, В3).
 * Баланс каждого — в «Моих картах»: в чипе он отнимал место у названий.
 *
 * Одно заведение — чипа заведения нет: выбирать не из чего. Чип «+ Заведения»
 * есть всегда, когда есть хоть одно: через него вступают в следующее (docs/02, 2.4).
 * У нового гостя без заведений туда же ведёт пустая карта.
 */
/** Выбранный чип — на виду, даже если он десятый. */
const reveal = (chip: HTMLButtonElement | null): void => {
  const row = chip?.parentElement
  if (chip != null && row != null) {
    row.scrollLeft = chip.offsetLeft - row.offsetLeft - 16
  }
}

export function VenueSwitch({
  memberships,
  selected,
  onSelect,
  addable = true,
}: {
  memberships: readonly WalletMembership[]
  selected: string
  onSelect: (tenantId: string) => void
  /** Чип «+» — только там, где выбирают заведение, а не раздел внутри него. */
  addable?: boolean
}): ReactElement | null {
  const t = useT()
  const brands = useVenueBrands()

  if (memberships.length === 0) {
    return null
  }

  const chips = memberships.length > 1 ? memberships : []

  return (
    <nav className="venue-switch" aria-label={t('card.venues.switch')}>
      {chips.map((membership) => (
        <button
          key={membership.tenantId}
          ref={membership.tenantId === selected ? reveal : undefined}
          className="venue-switch__chip"
          type="button"
          aria-pressed={membership.tenantId === selected}
          onClick={() => {
            onSelect(membership.tenantId)
          }}
        >
          <VenueLogo
            brand={brands.get(membership.tenantId)}
            name={membership.brandName}
            size="xs"
            tenantId={membership.tenantId}
          />
          <span>{membership.brandName}</span>
        </button>
      ))}
      {addable ? (
        <Link
          className="venue-switch__chip venue-switch__chip--add"
          to="/venues"
          aria-label={t('venues.add')}
        >
          {chips.length === 0 ? t('venues.add') : <span aria-hidden="true">+</span>}
        </Link>
      ) : null}
    </nav>
  )
}
