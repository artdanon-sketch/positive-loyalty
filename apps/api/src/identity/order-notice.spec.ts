import { describe, expect, it } from 'vitest'

import { FRESH_ORDER, isStale, noticeText, noticesFor } from './order-notice'
import type { OrderState } from './order-notice'

const state = (patch: Partial<OrderState> = {}): OrderState => ({ ...FRESH_ORDER, ...patch })

describe('О чём писать гостю', () => {
  it('новый заказ и «ждём оплату» — молчим: это сделал сам гость', () => {
    expect(noticesFor(FRESH_ORDER, state())).toEqual([])
    expect(noticesFor(state({ status: 'PICK_PAY' }), state({ status: 'AWAIT_PAY' }))).toEqual([])
  })

  it('статус сменился — одна новость; тот же статус — ни одной', () => {
    expect(noticesFor(state({ status: 'READ' }), state({ status: 'COOKING' }))).toEqual(['COOKING'])
    expect(noticesFor(state({ status: 'COOKING' }), state({ status: 'COOKING' }))).toEqual([])
  })

  it('просят согласовать замену — это важнее статуса и только один раз', () => {
    const asked = state({ status: 'COOKING', needsReply: true })
    expect(noticesFor(state({ status: 'READ' }), asked)).toEqual(['REPLY'])
    expect(noticesFor(asked, asked)).toEqual([])
  })

  it('оплата пришла — новость; наличные вместе с «доставлен» — нет', () => {
    const waiting = state({ status: 'AWAIT_PAY' })
    expect(noticesFor(waiting, state({ status: 'COOKING', paid: true }))).toEqual([
      'COOKING',
      'PAID',
    ])
    expect(noticesFor(state({ status: 'COURIER' }), state({ status: 'DONE', paid: true }))).toEqual(
      ['DONE'],
    )
  })

  it('ответ в чате — только более свежий, чем уже известный', () => {
    const first = new Date('2026-12-17T10:00:00Z')
    const answered = state({ staffMessageAt: first })
    expect(noticesFor(FRESH_ORDER, answered)).toEqual(['CHAT'])
    expect(noticesFor(answered, answered)).toEqual([])
    expect(
      noticesFor(answered, state({ staffMessageAt: new Date(first.getTime() + 1000) })),
    ).toEqual(['CHAT'])
  })
})

describe('Новость опоздала', () => {
  it('«готовим» после «доставлен» не шлём, ответ в чате — шлём', () => {
    expect(isStale('COOKING', state({ status: 'DONE' }))).toBe(true)
    expect(isStale('COOKING', state({ status: 'COOKING' }))).toBe(false)
    expect(isStale('REPLY', state({ needsReply: false }))).toBe(true)
    expect(isStale('PAID', state({ status: 'COOKING', paid: true }))).toBe(false)
    expect(isStale('CHAT', state({ status: 'DONE' }))).toBe(false)
  })
})

describe('Слова', () => {
  const order = { number: 412, prepMinutes: 30, service: 'DELIVERY' } as const

  it('номер и время — на языке гостя; незнакомый язык — русский', () => {
    expect(noticeText('COOKING', order, 'ru')).toBe('👨‍🍳 Готовим заказ №412, ~30 мин.')
    expect(noticeText('COOKING', { ...order, prepMinutes: null }, 'en')).toBe(
      '👨‍🍳 We are preparing order #412.',
    )
    expect(noticeText('COOKING', order, 'de')).toContain('Готовим')
  })

  it('«доставлен» — только доставке, самовывозу — «готов»', () => {
    expect(noticeText('DONE', order, 'ru')).toContain('доставлен')
    expect(noticeText('DONE', { ...order, service: 'PICKUP' }, 'ru')).toContain('готов')
  })

  it('незаполненных подстановок не остаётся ни в одном тексте', () => {
    const kinds = [
      'READ',
      'PICK_PAY',
      'CONFIRMED',
      'COOKING',
      'COURIER',
      'DONE',
      'CANCELLED',
    ] as const
    for (const kind of [...kinds, 'REPLY', 'PAID', 'CHAT'] as const) {
      for (const locale of ['ru', 'en', 'th', 'zh']) {
        const text = noticeText(kind, order, locale)
        expect(text).toContain('412')
        expect(text).not.toMatch(/[{}]/)
      }
    }
  })
})
