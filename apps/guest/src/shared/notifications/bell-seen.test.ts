import { describe, expect, it } from 'vitest'

import { freshCount } from './bell-seen'

describe('Колокольчик', () => {
  it('считает только новости после последнего открытия «Уведомлений»', () => {
    const items = [
      { publishedAt: '2026-12-16T10:00:00.000Z' },
      { publishedAt: '2026-12-14T10:00:00.000Z' },
    ]
    expect(freshCount(items, Date.parse('2026-12-15T00:00:00.000Z'))).toBe(1)
    expect(freshCount(items, 0)).toBe(2)
  })
})
