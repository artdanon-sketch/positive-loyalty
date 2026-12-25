import { describe, expect, it } from 'vitest'

import { activePointsIntent, POINTS_INTENT_TTL_MS } from './points-intent'

describe('«Коплю / Трачу» действует на один визит', () => {
  const at = new Date('2026-12-26T12:00:00Z')
  const after = (ms: number): number => at.getTime() + ms

  it('час — в силе, дальше — не выбирал', () => {
    const guest = { pointsIntent: 'SPEND', pointsIntentAt: at } as const
    expect(activePointsIntent(guest, after(0))).toBe('SPEND')
    expect(activePointsIntent(guest, after(POINTS_INTENT_TTL_MS - 1))).toBe('SPEND')
    expect(activePointsIntent(guest, after(POINTS_INTENT_TTL_MS))).toBeNull()
  })

  it('выбран до 26.12.2026, без времени, — не выбирал', () => {
    expect(activePointsIntent({ pointsIntent: 'SPEND', pointsIntentAt: null })).toBeNull()
  })
})
