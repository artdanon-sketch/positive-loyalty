import { luminance } from '@positive/contracts'
import { useLayoutEffect } from 'react'

import { useTheme } from '../theme/theme-context'

/**
 * Вид главной под заведение (владелец 25.12.2026: «Витрина», «Вечерний зал», «Мозаика»).
 *
 * ТЁМНЫЙ ЦВЕТ ЗАВЕДЕНИЯ В ТЁМНОЙ ТЕМЕ — ВЕЧЕРНИЙ ВИД: весь экран в его цвете, буквы
 * светлые, кнопки золотые. В светлой теме (она по умолчанию, 25.12.2026) у любого заведения
 * лист светлый, а цвет заведения достаётся кнопкам и ссылкам.
 */
const EVENING = 0.05
/** Белый текст на такой заливке — не меньше 4,5 : 1. */
const BUTTON = 0.18

const hex = (value: number): string => Math.round(value).toString(16).padStart(2, '0')

/** Тот же цвет, но не светлее, чем нужно белым буквам на кнопке. */
export function deepen(color: string): string {
  const parts = [1, 3, 5].map((from) => Number.parseInt(color.slice(from, from + 2), 16))
  let shade = color
  for (let share = 0.96; luminance(shade) > BUTTON; share -= 0.04) {
    shade = `#${parts.map((part) => hex(part * share)).join('')}`
  }
  return shade
}

export const isEvening = (color: string | null): boolean =>
  color !== null && luminance(color) <= EVENING

/** Пока экран открыт, цвета стоят на корне: нижнее меню вне экрана, а выглядит с ним одним целым. */
export function useVenueLook(tone: number, color: string | null): void {
  const { theme } = useTheme()

  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.look = theme === 'dark' && isEvening(color) ? 'evening' : 'day'
    root.style.setProperty('--look', color ?? `var(--venue-${String(tone)}-mark)`)
    root.style.setProperty(
      '--look-deep',
      color === null ? `var(--venue-${String(tone)}-mark)` : deepen(color),
    )

    return () => {
      delete root.dataset.look
      root.style.removeProperty('--look')
      root.style.removeProperty('--look-deep')
    }
  }, [tone, color, theme])
}
