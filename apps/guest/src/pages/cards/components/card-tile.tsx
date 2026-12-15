import type { ReactElement } from 'react'
import type { WalletMembership } from '@positive/contracts'
import { useNavigate } from 'react-router-dom'
import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { rememberSelectedVenue } from '../../card/hooks'
import { nameInitial, toneStyle, venueTone } from '../../card/venue-tone'

export function CardTile({ membership }: { membership: WalletMembership }): ReactElement {
  const format = useFormat()
  const t = useT()
  const navigate = useNavigate()

  return (
    <button
      className="tile"
      type="button"
      style={toneStyle(venueTone(membership.tenantId))}
      onClick={() => {
        rememberSelectedVenue(membership.tenantId)
        void navigate('/')
      }}
    >
      <span className="tile__cover" aria-hidden="true">
        <span className="tile__logo">{nameInitial(membership.brandName)}</span>
      </span>
      <span className="tile__balance" data-numeric="">
        {format.pointsNumber(membership.points)}
        <span className="tile__coin" aria-hidden="true" />
        <span className="visually-hidden">{` ${format.pointsUnit(membership.points)}`}</span>
      </span>
      <span className="tile__name">{membership.brandName}</span>
      {membership.tier === null ? null : (
        <span className="tile__tier">
          {t('cards.tier').replace('{name}', membership.tier.name)}
        </span>
      )}
    </button>
  )
}
