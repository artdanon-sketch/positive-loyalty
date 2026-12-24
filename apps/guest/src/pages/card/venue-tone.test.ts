import { describe, expect, it } from 'vitest'

import { VENUE_TONES, assignTones, nameInitial, preferredTone, venueTone } from './venue-tone'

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

  it('у заведений гостя цвета не совпадают: Kefir и ThaiNuki больше не одного тона', () => {
    const kefir = 'a42d01fe-e19c-4ef3-9ed8-3c5ef6d59554'
    const thai = 'e114b321-dab8-463a-baf7-ef7289abd292'
    // Тот самый случай с боя: по хэшу обоим выпадает один тон.
    expect(preferredTone(kefir)).toBe(preferredTone(thai))

    const tones = assignTones(new Map(), [thai, kefir])
    expect(tones.get(kefir)).not.toBe(tones.get(thai))
  })

  it('шесть заведений — шесть разных тонов; выданный тон за заведением закреплён', () => {
    const ids = Array.from(
      { length: 6 },
      (_, n) => `${String(n)}0000000-0000-4000-8000-000000000000`,
    )
    const tones = assignTones(new Map(), ids)
    expect(new Set(tones.values()).size).toBe(VENUE_TONES)

    const given = new Map([[ids[0]!, 4]])
    expect(assignTones(given, ids).get(ids[0]!)).toBe(4)
    expect(assignTones(given, ['новое']).get(ids[0]!)).toBe(4)
  })
})
