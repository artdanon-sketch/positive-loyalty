import { useState } from 'react'
import type { CSSProperties, ReactElement } from 'react'
import { inkOn } from '@positive/contracts'
import type { ListedVenue } from '@positive/contracts'

import { getApiUrl } from '../../../shared/config/api-url'
import { toneStyle, venueTone } from '../../card/venue-tone'
import { kindOf } from '../venue-kind'

import { KindIcon } from './kind-icon'

/** Фото; нет — логотип на цвете заведения; нет и его — значок категории. Битый адрес — как нет. */
export function VenueThumb({
  venue: { tenantId, brand, category, vertical },
  distance,
}: {
  venue: ListedVenue
  distance: string | null
}): ReactElement {
  const [broken, setBroken] = useState<readonly string[]>([])
  const image = [brand.cover, brand.logo].find(
    (candidate) => candidate !== null && !broken.includes(candidate.path),
  )
  const style = {
    ...toneStyle(venueTone(tenantId)),
    ...(brand.color === null ? {} : { '--tone': brand.color }),
  } as CSSProperties

  return (
    <span
      className="place__thumb"
      data-ink={brand.color === null ? 'light' : inkOn(brand.color)}
      style={style}
    >
      {image == null ? (
        <KindIcon kind={kindOf({ category, vertical })} />
      ) : (
        <img
          alt=""
          className={image === brand.cover ? 'place__photo' : 'place__logo'}
          loading="lazy"
          src={`${getApiUrl()}${image.path}`}
          onError={() => {
            setBroken((paths) => [...paths, image.path])
          }}
        />
      )}
      {distance === null ? null : <span className="place__far">{distance}</span>}
    </span>
  )
}
