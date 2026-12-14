import { describe, expect, it } from 'vitest'

import { tillRedeemsCode } from './pos-link'

describe('Где гость показывает код: tillRedeemsCode', () => {
  const linked = new Set(['t-pos'])

  it('кассы POSitive нет — гасит своя касса лояльности', () => {
    expect(tillRedeemsCode(linked, 't-own', 'gift:x', false)).toBe(true)
  })

  it('касса POSitive ещё не гасит подарки — «покажите администратору», кроме её собственных промокодов', () => {
    expect(tillRedeemsCode(linked, 't-pos', 'gift:x', false)).toBe(false)
    expect(tillRedeemsCode(linked, 't-pos', 'posgrant:t-pos:IRA20', false)).toBe(true)
  })

  it('касса POSitive гасит подарки кошелька (POS_TILL_REDEEMS_CODES=1) — любой код на кассе', () => {
    expect(tillRedeemsCode(linked, 't-pos', 'gift:x', true)).toBe(true)
    expect(tillRedeemsCode(linked, 't-pos', null, true)).toBe(true)
  })
})
