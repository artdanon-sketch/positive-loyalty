import { useState } from 'react'
import type { CSSProperties, ReactElement } from 'react'
import { inkOn, type VenueBrand } from '@positive/contracts'

import { getApiUrl } from '../../../shared/config/api-url'
import { nameInitial, toneStyle, venueTone } from '../venue-tone'

/**
 * Значок заведения: строки истории, «Начислили», «Друзья», «Новые заведения», чипы выбора,
 * «Мои карты». Один рисунок — гость узнаёт заведение на любом экране.
 *
 * ЛОГОТИП ЕСТЬ — он на цвете заведения (вариант А «Вывеска», владелец 23.12.2026). Нет или
 * не открылся — буква на тоне заведения (вариант В «Монограмма»): тон у каждого свой.
 */
export function VenueLogo({
  tenantId,
  name,
  brand,
  size = 'md',
  className = '',
}: {
  tenantId: string
  name: string
  /** Вывеска заведения; undefined/null — её не знаем, рисуем букву. */
  brand?: VenueBrand | null
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'fill'
  className?: string
}): ReactElement {
  const [broken, setBroken] = useState<string | null>(null)
  const logo = brand?.logo != null && brand.logo.path !== broken ? brand.logo : null
  const style = {
    ...toneStyle(venueTone(tenantId)),
    ...(brand?.color == null ? {} : { '--tone': brand.color }),
  } as CSSProperties

  return (
    <span
      className={`venue-logo venue-logo--${size}${logo === null ? '' : ' venue-logo--image'} ${className}`}
      style={style}
      data-ink={brand?.color == null ? undefined : inkOn(brand.color)}
      aria-hidden="true"
    >
      {logo === null ? (
        nameInitial(name)
      ) : (
        <img
          alt=""
          loading="lazy"
          src={`${getApiUrl()}${logo.path}`}
          onError={() => {
            setBroken(logo.path)
          }}
        />
      )}
    </span>
  )
}
