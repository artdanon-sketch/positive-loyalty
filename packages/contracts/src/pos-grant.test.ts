import { describe, expect, it } from 'vitest'

import { PosGrantCode, PutPosGrantInput, tillGiftOf } from './pos-grant.js'

const base = {
  phone: '+66812345678',
  title: '−20% на заказ',
  expiresAt: '2026-12-31T23:59:59+07:00',
}

describe('Промокод POSitive: код в пути', () => {
  it('приводится к верхнему регистру — гость набирает как угодно', () => {
    expect(PosGrantCode.parse('ira20')).toBe('IRA20')
  })

  it('дефис и подчёркивание внутри — как в POSitive', () => {
    expect(PosGrantCode.parse('new_year-25')).toBe('NEW_YEAR-25')
  })

  it('кириллица, пробел, дефис в начале, слишком коротко — отказ', () => {
    for (const bad of ['ИРА20', 'IRA 20', '-IRA20', 'AB']) {
      expect(PosGrantCode.safeParse(bad).success).toBe(false)
    }
  })
})

describe('Промокод POSitive: тело запроса', () => {
  it('лишние поля — отказ', () => {
    expect(PutPosGrantInput.safeParse({ ...base, extra: 1 }).success).toBe(false)
  })

  it('телефон только в E.164', () => {
    expect(PutPosGrantInput.safeParse({ ...base, phone: '0812345678' }).success).toBe(false)
  })
})

describe('Подарок кошелька на кассе POSitive: что он даёт', () => {
  it('акция конструктора — подарок из GIFT_CODE, без порога', () => {
    expect(
      tillGiftOf({
        kind: 'GIFT_CODE',
        gift: { kind: 'FIXED_OFF', amount: 20_000 },
        validityDays: 14,
      }),
    ).toEqual({ kind: 'FIXED_OFF', amount: 20_000, minCheck: 0 })
  })

  it('сертификат — из CERTIFICATE.value', () => {
    expect(
      tillGiftOf({
        kind: 'CERTIFICATE',
        value: { kind: 'PERCENT_OFF', percent: 10, maxDiscount: 30_000 },
        validityDays: 30,
      }),
    ).toEqual({ kind: 'PERCENT_OFF', percent: 10, maxDiscount: 30_000, minCheck: 0 })
  })

  it('подарок из карточки и партнёрское блюдо — как лежат, с порогом', () => {
    expect(tillGiftOf({ kind: 'FREE_ITEM', itemName: 'Десерт', minCheck: 50_000 })).toEqual({
      kind: 'FREE_ITEM',
      itemName: 'Десерт',
      minCheck: 50_000,
    })
  })

  it('баллы и штампы партнёрства, кэшбэк, мусор — касса не гасит', () => {
    for (const reward of [
      { kind: 'FIXED_POINTS', amount: 100 },
      { kind: 'GIFT_STAMPS', count: 2 },
      { kind: 'EARN_PERCENT', percent: 5 },
      null,
      'x',
      { kind: 'GIFT_CODE' },
    ]) {
      expect(tillGiftOf(reward)).toBeNull()
    }
  })
})
