import { useId } from 'react'
import type { CSSProperties, ReactElement } from 'react'
import type { VenueBrand, WalletMembership } from '@positive/contracts'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'

import { HowLink } from '../../card/components/venue-card'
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
  const sum = format.pointsNumber(points)

  return (
    <section className="shared-cards" aria-labelledby={titleId}>
      <ul className="tiles">
        {memberships.map((membership) => (
          <li key={membership.tenantId}>
            <CardTile brand={brands.get(membership.tenantId)} membership={membership} shared />
          </li>
        ))}
      </ul>
      <div className="shared-cards__sum">
        <div>
          <h2 className="shared-cards__title" id={titleId}>
            {t('cards.shared.title')}
          </h2>
          <p>{t('cards.shared.text')}</p>
          <HowLink />
        </div>
        <b
          className="shared-cards__balance"
          style={{ '--len': sum.length } as CSSProperties}
          data-numeric=""
        >
          {sum}
          <span className="visually-hidden">{` ${format.pointsUnit(points)}`}</span>
        </b>
      </div>
    </section>
  )
}
