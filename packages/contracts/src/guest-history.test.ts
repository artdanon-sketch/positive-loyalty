import { describe, expect, it } from 'vitest'

import { normalizeGuestPhone, OtpRequestInput } from './guest.js'
import { GuestHistoryEntry } from './guest-history.js'

const entry = {
  id: '00000000-0000-4000-8000-000000000000',
  at: '2026-12-11T10:00:00.000Z',
  tenantId: '00000000-0000-4000-8000-000000000001',
  venue: 'Kata Beach Kitchen',
  type: 'GRANT',
  points: 100,
  basisAmount: null,
  balanceAfter: 100,
}

describe('История гостя: незнакомый вид записи (ревью круга 1, Ж4)', () => {
  it('вид, которого сборка не знает, — общая подпись, а не ошибка всей страницы', () => {
    const parsed = GuestHistoryEntry.parse({ ...entry, kind: 'PARTNER_GIFT', note: null })

    expect(parsed.kind).toBe('OTHER')
  })

  it('без kind — по-прежнему без kind', () => {
    expect(GuestHistoryEntry.parse(entry).kind).toBeUndefined()
  })
})

describe('Телефон гостя при входе (ревью круга 1, О3)', () => {
  it('ноль после +66 убирается на сервере, у всех клиентов', () => {
    expect(OtpRequestInput.parse({ phone: '+66 0910000951' }).phone).toBe('+66910000951')
    expect(OtpRequestInput.parse({ phone: '+66910000951' }).phone).toBe('+66910000951')
  })

  it('местный номер без +66 — тайский (круг 2, В6)', () => {
    expect(OtpRequestInput.parse({ phone: '0910000922' }).phone).toBe('+66910000922')
    expect(OtpRequestInput.parse({ phone: '091 000 0922' }).phone).toBe('+66910000922')
    // Городской — девять цифр с нулём.
    expect(normalizeGuestPhone('076123456')).toBe('+6676123456')
    // Короткое с нулём — не телефон, проверка его отвергнет.
    expect(normalizeGuestPhone('05466')).toBe('05466')
    // Иностранные местные номера не трогаются (ревью круга 2, Ж3).
    expect(normalizeGuestPhone('0412 345 678')).toBe('0412345678')
    expect(normalizeGuestPhone('0212345678')).toBe('0212345678')
    expect(OtpRequestInput.safeParse({ phone: '0412 345 678' }).success).toBe(false)
  })

  it('чужие коды стран не трогаются', () => {
    expect(normalizeGuestPhone('+7 (912) 000-11-22')).toBe('+79120001122')
  })
})
