import { luminance } from '@positive/contracts'
import { describe, expect, it } from 'vitest'

import { deepen, isEvening } from './venue-look'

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
