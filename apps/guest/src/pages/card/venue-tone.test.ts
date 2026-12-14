import { describe, expect, it } from 'vitest'

import { VENUE_TONES, nameInitial, venueTone } from './venue-tone'

describe('Цвет и буква заведения (вид A+C)', () => {
  it('тон стабилен для заведения и лежит в 1…6', () => {
    const id = '10000000-0000-4000-8000-000000000001'
    expect(venueTone(id)).toBe(venueTone(id))
    for (const tenant of ['a', 'b', 'c', id, '44444444-4444-4444-8444-444444444444']) {
      const tone = venueTone(tenant)
      expect(tone).toBeGreaterThanOrEqual(1)
      expect(tone).toBeLessThanOrEqual(VENUE_TONES)
    }
  })

  it('буква — первая буква названия; тайская предписная гласная пропускается', () => {
    expect(nameInitial('Kefir')).toBe('K')
    expect(nameInitial('«кафе» у моря')).toBe('К')
    expect(nameInitial('เคเฟอร์')).toBe('ค')
    expect(nameInitial('   ')).toBe('•')
  })
})
