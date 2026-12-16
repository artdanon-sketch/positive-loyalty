import { describe, expect, it } from 'vitest'

import { inkOn } from './brand-ink.js'

describe('Текст поверх цвета заведения', () => {
  it('на светлом — тёмный, на тёмном и насыщенном — белый', () => {
    expect(inkOn('#ffffff')).toBe('dark')
    expect(inkOn('#ffd400')).toBe('dark')
    expect(inkOn('#f97316')).toBe('dark')
    expect(inkOn('#0a0e14')).toBe('light')
    expect(inkOn('#7c3aed')).toBe('light')
    expect(inkOn('#0a9be8')).toBe('light')
  })
})
