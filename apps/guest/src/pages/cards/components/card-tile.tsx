import type { ReactElement } from 'react'
import { inkOn, type VenueBrand, type WalletMembership } from '@positive/contracts'
import { useNavigate } from 'react-router-dom'
import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { rememberSelectedVenue } from '../../card/hooks'
import { VenueLogo } from '../../card/components/venue-logo'
import { toneStyle, venueTone } from '../../card/venue-tone'

/** Строже обычных 0,3: статус на плитке мелкий, белому нужно 4,5 : 1. */
const SMALL_INK = 0.18

/**
 * Плитка карты целиком в цвете заведения (вид «Мозаика», владелец 25.12.2026). Общие баллы —
 * квадрат рядом с соседом, сумма под ними; свои — строка во всю ширину с числом справа.
 */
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
      className={shared ? 'tile' : 'tile tile--wide'}
      type="button"
      data-ink={brand?.color == null ? 'light' : inkOn(brand.color, SMALL_INK)}
      style={{
        ...toneStyle(venueTone(membership.tenantId)),
        ...(brand?.color == null ? {} : { '--tone': brand.color }),
      }}
      onClick={() => {
        rememberSelectedVenue(membership.tenantId)
        void navigate('/')
      }}
    >
      <VenueLogo
        brand={brand}
        className="tile__logo"
        name={membership.brandName}
        size="fill"
        tenantId={membership.tenantId}
      />
      <span className="tile__text">
        <b className="tile__name">{membership.brandName}</b>
        <span className="tile__tier">
          {membership.tier === null
            ? shared
              ? null
              : t('cards.own')
            : t('cards.tier').replace('{name}', membership.tier.name)}
        </span>
      </span>
      {shared ? null : (
        <span className="tile__balance" data-numeric="">
          {format.pointsNumber(membership.points)}
          <span className="visually-hidden">{` ${format.pointsUnit(membership.points)}`}</span>
        </span>
      )}
    </button>
  )
}
