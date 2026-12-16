import { useState } from 'react'
import type { ReactElement } from 'react'
import type { GuestCatalogItem } from '@positive/contracts'

const TONES = 3

/**
 * Картинка подарка. Фото нет или не открылось — плитка с самим названием: пустой цветной
 * прямоугольник читается как ошибка загрузки (снимок владельца 16.12.2026). Тон — от
 * названия, чтобы один и тот же подарок был одного цвета на всех экранах.
 */
export function GiftArt({
  gift,
  large = false,
}: {
  gift: Pick<GuestCatalogItem, 'name' | 'imageUrl'>
  large?: boolean
}): ReactElement {
  const [broken, setBroken] = useState(false)
  const size = large ? ' gift-art--large' : ''

  if (gift.imageUrl !== null && !broken) {
    return (
      <img
        alt=""
        className={`gift-art${size}`}
        loading="lazy"
        src={gift.imageUrl}
        onError={() => {
          setBroken(true)
        }}
      />
    )
  }

  const tone = ([...gift.name].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % TONES) + 1

  return (
    <span className={`gift-art gift-art--tone-${String(tone)}${size}`} aria-hidden="true">
      {gift.name}
    </span>
  )
}
