import type { ReactElement } from 'react'
import type { VenueBrand, WalletMembership } from '@positive/contracts'
import { useNavigate } from 'react-router-dom'
import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { rememberSelectedVenue } from '../../card/hooks'
import { VenueLogo } from '../../card/components/venue-logo'
import { toneStyle, venueTone } from '../../card/venue-tone'

/** Плитка карты: вывеска заведения на его цвете, нет вывески — буква на его тоне. */
export function CardTile({
  membership,
  brand,
  shared = false,
}: {
  membership: WalletMembership
  brand: VenueBrand | undefined
  /** Баллы общие с соседними плитками: сумма стоит над ними, здесь её не повторяем. */
  shared?: boolean
}): ReactElement {
  const format = useFormat()
  const t = useT()
  const navigate = useNavigate()

  return (
    <button
      className="tile"
      type="button"
      style={{
        ...toneStyle(venueTone(membership.tenantId)),
        ...(brand?.color == null ? {} : { '--tone': brand.color }),
      }}
      onClick={() => {
        rememberSelectedVenue(membership.tenantId)
        void navigate('/')
      }}
    >
      <span className="tile__cover" aria-hidden="true">
        <VenueLogo
          brand={brand}
          className="tile__logo"
          name={membership.brandName}
          size="fill"
          tenantId={membership.tenantId}
        />
      </span>
      {shared ? null : (
        <span className="tile__balance" data-numeric="">
          {format.pointsNumber(membership.points)}
          <span className="tile__coin" aria-hidden="true" />
          <span className="visually-hidden">{` ${format.pointsUnit(membership.points)}`}</span>
        </span>
      )}
      <span className="tile__name">{membership.brandName}</span>
      {membership.tier === null ? null : (
        <span className="tile__tier">
          {t('cards.tier').replace('{name}', membership.tier.name)}
        </span>
      )}
    </button>
  )
}
