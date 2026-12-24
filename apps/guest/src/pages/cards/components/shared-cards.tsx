import { useId } from 'react'
import type { ReactElement } from 'react'
import type { VenueBrand, WalletMembership } from '@positive/contracts'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'

import { CardTile } from './card-tile'

/** Заведения с общими баллами одним блоком: сумма одна на всех, на плитках её нет. */
export function SharedCards({
  memberships,
  brands,
}: {
  memberships: readonly WalletMembership[]
  brands: ReadonlyMap<string, VenueBrand>
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const titleId = useId()
  const points = memberships[0]?.points ?? 0

  return (
    <section className="shared-cards" aria-labelledby={titleId}>
      <div className="shared-cards__head">
        <h2 className="shared-cards__title" id={titleId}>
          {t('cards.shared.title')}
        </h2>
        <span className="tile__balance shared-cards__balance" data-numeric="">
          {format.pointsNumber(points)}
          <span className="tile__coin" aria-hidden="true" />
          <span className="visually-hidden">{` ${format.pointsUnit(points)}`}</span>
        </span>
      </div>
      <p className="shared-cards__text">{t('cards.shared.text')}</p>
      <ul className="tiles">
        {memberships.map((membership) => (
          <li key={membership.tenantId}>
            <CardTile brand={brands.get(membership.tenantId)} membership={membership} shared />
          </li>
        ))}
      </ul>
    </section>
  )
}
