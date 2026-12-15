import { describe, expect, it } from 'vitest'

import { bpToPct, PartnerSaleInput, pctToBp, PutPartnerInput } from './partner.js'

describe('Блогер-партнёр: контракт POSitive ↔ Loyalty', () => {
  it('процент с одной десятой хранится целым в сотых и возвращается тем же', () => {
    for (const pct of [0, 0.1, 10, 12.5, 33.3, 100]) {
      expect(bpToPct(pctToBp(pct))).toBe(pct)
    }
    expect(pctToBp(12.5)).toBe(1250)
    expect(pctToBp(0.1)).toBe(10)
  })

  it('PUT без ставки — значения по умолчанию владельца: 10 %, 3 месяца, деньгами, 7 дней', () => {
    expect(PutPartnerInput.parse({ name: 'Анна' })).toEqual({
      name: 'Анна',
      reward: { pct: 10, firstOrderFixed: 0, months: 3, cap: null, payout: 'money' },
      holdDays: 7,
      isActive: true,
    })
  })

  it('два знака после запятой, лишнее поле и дробные деньги не проходят', () => {
    expect(PutPartnerInput.safeParse({ name: 'А', reward: { pct: 12.55 } }).success).toBe(false)
    expect(PutPartnerInput.safeParse({ name: 'А', tenantId: 'x' }).success).toBe(false)
    expect(
      PartnerSaleInput.safeParse({
        promoCode: 'ANNA10',
        receiptId: 'r',
        paidMoney: 10.5,
        paidAt: '2026-12-15T15:31:00Z',
      }).success,
    ).toBe(false)
  })

  it('промокод приводится к верхнему регистру', () => {
    const parsed = PartnerSaleInput.parse({
      promoCode: 'anna10',
      receiptId: 'r',
      paidMoney: 100,
      paidAt: '2026-12-15T15:31:00Z',
    })
    expect(parsed.promoCode).toBe('ANNA10')
  })
})
