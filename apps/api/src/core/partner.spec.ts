import { describe, expect, it } from 'vitest'

import { addMonths, partnerPhoneHash, pctOf, receiptKeyOf, reversedTarget } from './partner.service'

describe('Деньги блогера: чистые расчёты', () => {
  it('ключ чека — UUID POSitive до первого «:»', () => {
    const id = '0b6c5f0e-9a43-4b7e-8d55-1f1a2b3c4d5e'
    expect(receiptKeyOf(id)).toBe(id)
    expect(receiptKeyOf(`${id}:2`)).toBe(id)
    expect(receiptKeyOf(`${id}:g1:2`)).toBe(id)
  })

  it('процент — целыми сатангами вниз', () => {
    expect(pctOf(125_000, 1000)).toBe(12_500)
    expect(pctOf(999, 1250)).toBe(124)
    expect(pctOf(0, 1000)).toBe(0)
  })

  it('возврат снимает соразмерно и не больше начисленного', () => {
    expect(reversedTarget(12_500, 125_000, 50_000)).toBe(5_000)
    expect(reversedTarget(12_500, 125_000, 125_000)).toBe(12_500)
    expect(reversedTarget(12_500, 125_000, 999_999)).toBe(12_500)
    expect(reversedTarget(500, 0, 0)).toBe(500)
  })

  it('месяцы — календарно: 31 января + 1 = 28 февраля', () => {
    expect(addMonths(new Date('2026-01-15T10:00:00Z'), 1).toISOString()).toBe(
      '2026-02-15T10:00:00.000Z',
    )
    expect(addMonths(new Date('2026-01-31T10:00:00Z'), 1).toISOString()).toBe(
      '2026-02-28T10:00:00.000Z',
    )
    expect(addMonths(new Date('2026-11-30T00:00:00Z'), 3).toISOString()).toBe(
      '2027-02-28T00:00:00.000Z',
    )
  })

  it('телефон — хешем с солью заведения: в двух заведениях разные строки, номера в строке нет', () => {
    const a = partnerPhoneHash('t1', '+66812345678')
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(a).not.toBe(partnerPhoneHash('t2', '+66812345678'))
    expect(a).toBe(partnerPhoneHash('t1', '+66812345678'))
  })
})
