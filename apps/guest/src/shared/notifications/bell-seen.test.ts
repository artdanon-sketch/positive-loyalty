import { describe, expect, it } from 'vitest'

import { bellSeenAt, freshCount, markBellSeen } from './bell-seen'

describe('Колокольчик', () => {
  it('считает только новости после последнего открытия «Уведомлений»', () => {
    const items = [
      { publishedAt: '2026-12-16T10:00:00.000Z' },
      { publishedAt: '2026-12-14T10:00:00.000Z' },
    ]
    expect(freshCount(items, Date.parse('2026-12-15T00:00:00.000Z'))).toBe(1)
    expect(freshCount(items, 0)).toBe(2)
  })
  it('прочитанным считается самая свежая показанная новость — по часам сервера', () => {
    window.localStorage.clear()
    markBellSeen([
      { publishedAt: '2026-12-16T10:00:00.000Z' },
      { publishedAt: '2026-12-14T10:00:00.000Z' },
    ])
    expect(bellSeenAt()).toBe(Date.parse('2026-12-16T10:00:00.000Z'))
    // Старая лента не отматывает отметку назад.
    markBellSeen([{ publishedAt: '2026-12-01T10:00:00.000Z' }])
    expect(bellSeenAt()).toBe(Date.parse('2026-12-16T10:00:00.000Z'))
  })
})
