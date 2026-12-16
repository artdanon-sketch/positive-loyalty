import { describe, expect, it } from 'vitest'

import { circleOf, earnedFrom, isFromFriend, shortName, sumSince } from './referral-earnings'

describe('«Заработано на друзьях»: расчёты', () => {
  it('ИМЯ ДРУГА — ПЕРВОЕ СЛОВО И ИНИЦИАЛ ВТОРОГО; БЕЗ ИМЕНИ — NULL', () => {
    expect(shortName('Анна Котова')).toBe('Анна К.')
    expect(shortName('  Dao  ')).toBe('Dao')
    expect(shortName('Maria Elena Sanchez')).toBe('Maria E.')
    expect(shortName('   ')).toBeNull()
    expect(shortName(null)).toBeNull()
    // Касса заводит гостя по телефону — другу номер не показываем.
    expect(shortName('+66 81 234 5678')).toBeNull()
    expect(shortName('Анна 0812345678')).toBeNull()
    expect(shortName('Anna 2')).toBe('Anna 2.')
  })

  it('ДРУГ ПРИНОСИТ РАЗОВУЮ НАГРАДУ И ПРОЦЕНТ СО СВОИХ ЧЕКОВ, НЕ ЧУЖИХ', () => {
    expect(isFromFriend('referral:f1', 'f1')).toBe(true)
    expect(isFromFriend('referral-share:f1:r9:1', 'f1')).toBe(true)
    // id-префикс другого друга не должен совпасть.
    expect(isFromFriend('referral:f10', 'f1')).toBe(false)
    expect(isFromFriend('referral-share:f10:r9:1', 'f1')).toBe(false)
  })

  it('КРУГ — ИЗ КЛЮЧА, ДАЖЕ ЕСЛИ В НОМЕРЕ ЧЕКА ЕСТЬ ДВОЕТОЧИЯ', () => {
    expect(circleOf('referral:f1')).toBe(0)
    expect(circleOf('referral-share:f1:r9:1')).toBe(1)
    expect(circleOf('referral-share:f2:kefir:2026:17:3')).toBe(3)
  })

  it('СУММА ПО ДРУГУ И ЗА ОКНО ДНЕЙ', () => {
    const rows = [
      { idempotencyKey: 'referral:f1', amount: 10_000, createdAt: new Date('2026-11-01') },
      { idempotencyKey: 'referral-share:f1:r1:1', amount: 500, createdAt: new Date('2026-12-05') },
      { idempotencyKey: 'referral-share:f2:r2:2', amount: 300, createdAt: new Date('2026-12-06') },
    ]
    expect(earnedFrom(rows, 'f1')).toBe(10_500)
    expect(sumSince(rows, new Date('2026-12-01'))).toBe(800)
  })
})
