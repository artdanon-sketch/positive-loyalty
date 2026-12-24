import { luminance } from '@positive/contracts'
import { renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'

import { ThemeContext } from '../theme/theme-context'
import { deepen, isEvening, useVenueLook } from './venue-look'

describe('вид под цвет заведения', () => {
  it('тёмно-вишнёвый — вечерний; голубой, жёлтый и «цвета нет» — светлый', () => {
    expect(isEvening('#4a0f18')).toBe(true)
    expect(isEvening('#009de0')).toBe(false)
    expect(isEvening('#ffd400')).toBe(false)
    expect(isEvening(null)).toBe(false)
  })

  it.each(['#009de0', '#ffd400', '#ffffff', '#4a0f18'])(
    'белые буквы на кнопке читаются при цвете %s',
    (color) => {
      expect(1.05 / (luminance(deepen(color)) + 0.05)).toBeGreaterThanOrEqual(4.5)
    },
  )
})

describe('вечерний вид и тема', () => {
  it.each([
    ['light', 'day'],
    ['dark', 'evening'],
  ] as const)('тёмный цвет заведения в теме %s даёт вид %s', (theme, look) => {
    const { unmount } = renderHook(
      () => {
        useVenueLook(1, '#610805')
      },
      {
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(
            ThemeContext.Provider,
            { value: { theme, toggleTheme: () => undefined } },
            children,
          ),
      },
    )

    expect(document.documentElement.dataset.look).toBe(look)
    unmount()
  })
})
