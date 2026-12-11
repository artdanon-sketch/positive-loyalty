import { describe, expect, it } from 'vitest'
import type { GuestHistoryEntry } from '@positive/contracts'

import { formatBaht } from '../../shared/format/baht'
import { dictionaries } from '../../shared/i18n/dictionaries'
import {
  HISTORY_KIND_LABEL,
  HISTORY_LABEL,
  historyLabel,
  historyTone,
  signedPoints,
} from './history-labels'

/**
 * История — то место, где гость проверяет нас на честность. Строка «ADJUST»
 * или «+-80» здесь выглядит как сбой, даже когда всё работает.
 */

const entry = (points: number): GuestHistoryEntry => ({
  id: '00000000-0000-4000-8000-000000000000',
  at: '2026-09-18T10:00:00.000Z',
  tenantId: '00000000-0000-4000-8000-000000000001',
  venue: 'Kata Beach Kitchen',
  type: 'EARN',
  points,
  basisAmount: null,
  balanceAfter: 0,
})

describe('История: как показываем баллы', () => {
  it('НАЧИСЛЕНИЕ С ПЛЮСОМ, СПИСАНИЕ С ТИПОГРАФСКИМ МИНУСОМ — В БАТАХ, КАК БАЛАНС', () => {
    expect(signedPoints(3_950)).toBe(`+${formatBaht(3_950)}`)
    expect(signedPoints(-2_500)).toBe(`−${formatBaht(2_500)}`)
  })

  it('НОЛЬ ОСТАЁТСЯ НУЛЁМ, БЕЗ ЗНАКА: ОТМЕНА БЕЗ БАЛЛОВ — НЕ ПОТЕРЯ', () => {
    expect(signedPoints(0)).toBe(formatBaht(0))
  })

  it('ЗНАК ОПЕРАЦИИ ЧИТАЕТСЯ ИЗ ЧИСЛА, А НЕ ИЗ ТИПА ЗАПИСИ', () => {
    expect(historyTone(entry(10))).toBe('up')
    expect(historyTone(entry(-10))).toBe('down')
    expect(historyTone(entry(0))).toBe('flat')
  })
})

describe('История: человеческие названия', () => {
  it('У КАЖДОГО ТИПА ЗАПИСИ ЕСТЬ СВОЯ ПОДПИСЬ — НИ ОДИН НЕ ПОКАЖЕТСЯ КОДОМ', () => {
    for (const type of ['EARN', 'REDEEM', 'EXPIRE', 'ADJUST', 'REVERSAL', 'GRANT'] as const) {
      expect(HISTORY_LABEL[type]).toMatch(/^history\.kind\./)
    }
  })

  it('ПОДПИСИ НЕ ПОВТОРЯЮТСЯ: ПОКУПКА И ПОДАРОК — РАЗНЫЕ СОБЫТИЯ', () => {
    const labels = Object.values(HISTORY_LABEL)

    expect(new Set(labels).size).toBe(labels.length)
  })
})

describe('История: подписи по смыслу (круг 1, В6)', () => {
  const t = (key: keyof typeof dictionaries.ru): string => dictionaries.ru[key]

  it('ПОДАРОК ЗА БАЛЛЫ — С НАЗВАНИЕМ, ПРИВЕТСТВЕННЫЕ И ДРУГ — НЕ «ПОДАРОК»', () => {
    expect(
      historyLabel({ ...entry(-12_000), type: 'REDEEM', kind: 'GIFT_FOR_POINTS', note: 'Кофе' }, t),
    ).toBe('Подарок за баллы: Кофе')
    expect(historyLabel({ ...entry(5_000), type: 'GRANT', kind: 'WELCOME', note: null }, t)).toBe(
      'Приветственные баллы',
    )
    expect(
      historyLabel({ ...entry(10_000), type: 'GRANT', kind: 'REFERRAL_FRIEND', note: null }, t),
    ).toBe('Награда за друга')
    expect(
      historyLabel({ ...entry(-6_250), type: 'REVERSAL', kind: 'REFUND', note: null }, t),
    ).toBe('Возврат по чеку')
  })

  it('СТАРЫЙ СЕРВЕР БЕЗ kind — ПОДПИСЬ ПО ТИПУ, КАК РАНЬШЕ', () => {
    expect(historyLabel(entry(100), t)).toBe(t(HISTORY_LABEL.EARN))
  })

  it('У КАЖДОГО СМЫСЛА СВОЯ СТРОКА, И ОНА ЕСТЬ В ОБОИХ ЯЗЫКАХ', () => {
    for (const key of Object.values(HISTORY_KIND_LABEL)) {
      expect(dictionaries.ru[key]).toBeTruthy()
      expect(dictionaries.en[key]).toBeTruthy()
    }
    const distinct = new Set(Object.values(HISTORY_KIND_LABEL))
    expect(distinct.size).toBe(Object.keys(HISTORY_KIND_LABEL).length)
  })
})
