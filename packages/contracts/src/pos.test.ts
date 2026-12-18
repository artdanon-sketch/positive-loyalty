import { describe, expect, it } from 'vitest'

import { cardCodeFromPhone, PosGuestQuery, PreviewInput } from './pos.js'

/**
 * Вход предрасчёта. Главное — что флаг «скидку не дали» необязателен: касса,
 * обновившаяся позже сервера, его не шлёт и работает как раньше.
 */

const MEMBERSHIP = '6d2b7a9e-3f4c-4b8a-9c1d-2e5f6a7b8c9d'

describe('Предрасчёт: вход', () => {
  it('ОБЫЧНЫЙ ЧЕК — БЕЗ ФЛАГА, СКИДКА ПО РЕЖИМУ ПРОГРАММЫ', () => {
    const parsed = PreviewInput.parse({ membershipId: MEMBERSHIP, amount: 100_000 })

    expect(parsed.withoutDiscount).toBeUndefined()
    expect(parsed.redeemRequested).toBe(0)
  })

  it('ЧЕК ИЗ ОЧЕРЕДИ ПРИХОДИТ С «БЕЗ СКИДКИ»', () => {
    expect(
      PreviewInput.safeParse({ membershipId: MEMBERSHIP, amount: 100_000, withoutDiscount: true })
        .success,
    ).toBe(true)
  })

  it('СУММУ СКИДКИ КАССА НЕ ПРИСЫЛАЕТ: ЕЁ СЧИТАЕТ СЕРВЕР', () => {
    expect(
      PreviewInput.safeParse({ membershipId: MEMBERSHIP, amount: 100_000, discount: 5_000 })
        .success,
    ).toBe(false)
  })
})

describe('Поиск гостя на кассе: код карты', () => {
  it('касса POSitive шлёт код как phone=+NNNNNN — он проходит и читается как код', () => {
    expect(PosGuestQuery.safeParse({ phone: '+482173' }).success).toBe(true)
    expect(cardCodeFromPhone('+482173')).toBe('482173')
  })

  it('настоящий телефон кодом не считается', () => {
    expect(cardCodeFromPhone('+66910000901')).toBeNull()
  })

  it('семь цифр — ни телефон, ни код', () => {
    expect(PosGuestQuery.safeParse({ phone: '+4821733' }).success).toBe(false)
  })

  it('участие из заказа — только UUID и только одно', () => {
    const membershipId = '0b0f7a55-1f5b-4f3c-9d43-0a7f3d1f7c11'
    expect(PosGuestQuery.parse({ membershipId }).membershipId).toBe(membershipId)
    expect(PosGuestQuery.safeParse({ membershipId: 'mm-1' }).success).toBe(false)
    expect(PosGuestQuery.safeParse({ membershipId, phone: '+66910000901' }).success).toBe(false)
  })

  it('code с ведущим нулём не принимается, два параметра сразу — тоже', () => {
    expect(PosGuestQuery.safeParse({ code: '082173' }).success).toBe(false)
    expect(PosGuestQuery.safeParse({ code: '482173', phone: '+66910000901' }).success).toBe(false)
  })
})

describe('Поиск гостя на кассе: телефон с нулём после +66', () => {
  it('нормализуется так же, как при входе гостя', () => {
    const parsed = PosGuestQuery.parse({ phone: '+660910000951' })
    expect(parsed.phone).toBe('+66910000951')
    // Код карты разбором номера не задевается.
    expect(PosGuestQuery.parse({ phone: '+482173' }).phone).toBe('+482173')
  })

  it('местный номер без +66 — тоже (круг 2, В6)', () => {
    expect(PosGuestQuery.parse({ phone: '0910000922' }).phone).toBe('+66910000922')
  })
})
