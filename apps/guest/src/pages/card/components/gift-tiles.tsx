import type { ReactElement } from 'react'
import type { GuestCatalogItem } from '@positive/contracts'
import { Link } from 'react-router-dom'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { giftPriceText } from '../nearest-gift'
import { GiftArt } from './gift-art'

/** Подарки за баллы плитками: лентой на главной, сеткой на экране подарка. Нажал — экран подарка. */
export function GiftTiles({
  items,
  points,
  grid = false,
}: {
  items: readonly GuestCatalogItem[]
  points: number
  grid?: boolean
}): ReactElement {
  const t = useT()
  const format = useFormat()

  return (
    <ul className={grid ? 'rewards__grid' : 'rewards__list'}>
      {items.map((item) => (
        <li key={item.id}>
          <Link
            className={item.affordable ? 'rewards__item' : 'rewards__item rewards__item--far'}
            to={`/gift/${item.id}`}
          >
            <GiftArt gift={item} />
            <span className="rewards__name">{item.name}</span>
            <span className="rewards__price" data-numeric="">
              {giftPriceText(item, points, t, format.points)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
