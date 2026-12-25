import { describe, expect, it } from 'vitest'

import { chartDays, daysOf, lastDays, mergeFirstDays, totalsOf } from './overview-math'
import type { GuestDay } from './overview-math'

const row = (guestId: string, day: string, over: Partial<GuestDay> = {}): GuestDay => ({
  guestId,
  day,
  receipts: 1,
  purchases: 10_000,
  earned: 500,
  spent: 0,
  ...over,
})

describe('Счёт первого экрана владельца', () => {
  it('гость двух заведений за день — один гость, а деньги складываются', () => {
    const rows = [row('анна', '2026-12-26'), row('анна', '2026-12-26'), row('олег', '2026-12-26')]
    const first = new Map([
      ['анна', '2026-12-01'],
      ['олег', '2026-12-26'],
    ])

    expect(totalsOf(rows, '2026-12-26', first)).toEqual({
      guests: 2,
      newGuests: 1,
      returned: 1,
      purchases: 30_000,
      receipts: 3,
      pointsEarned: 1_500,
      pointsSpent: 0,
    })
  })

  it('дни до начала периода не считаются; одно списание гостем не делает', () => {
    const rows = [
      row('анна', '2026-12-25'),
      row('олег', '2026-12-26', { receipts: 0, purchases: 0, earned: 0, spent: 300 }),
    ]

    expect(totalsOf(rows, '2026-12-26', new Map())).toMatchObject({
      guests: 0,
      purchases: 0,
      pointsSpent: 300,
    })
  })

  it('впервые в сеть: самый ранний визит, а неизвестная дата — не «впервые»', () => {
    const merged = mergeFirstDays([
      new Map([
        ['анна', '2026-12-26'],
        ['вера', null],
      ]),
      new Map([
        ['анна', '2026-11-02'],
        ['вера', '2026-12-26'],
      ]),
    ])

    expect(merged.get('анна')).toBe('2026-11-02')
    expect(
      totalsOf([row('анна', '2026-12-26'), row('вера', '2026-12-26')], '2026-12-26', merged),
    ).toMatchObject({ newGuests: 0, returned: 2 })
  })

  it('график: пустые дни нулями, каждый гость раз в день', () => {
    const days = lastDays('2026-01-02', 3)

    expect(days).toEqual(['2025-12-31', '2026-01-01', '2026-01-02'])
    expect(
      daysOf(
        [row('анна', '2026-01-02'), row('анна', '2026-01-02'), row('олег', '2026-01-02')],
        days,
        new Map([['анна', '2026-01-02']]),
      ),
    ).toEqual([
      { date: '2025-12-31', new: 0, returning: 0 },
      { date: '2026-01-01', new: 0, returning: 0 },
      { date: '2026-01-02', new: 1, returning: 1 },
    ])
  })

  it('у «Сегодня» график всё равно за неделю', () => {
    expect([chartDays('today'), chartDays('7d'), chartDays('30d')]).toEqual([7, 7, 30])
  })
})
