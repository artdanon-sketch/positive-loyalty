import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { parseResponse } from './parse-response.js'

const Card = z.object({ name: z.string(), tier: z.object({ id: z.number() }).strict() }).strict()
const Wallet = z.object({ items: z.array(Card) }).strict()

const card = { name: 'Kefir', tier: { id: 1 } }

describe('parseResponse — ответ сервера новее экранов', () => {
  it('незнакомые поля на любой глубине отбрасываются, знакомое остаётся', () => {
    const payload = {
      items: [{ ...card, partner: false, tier: { id: 1, color: 'red' } }, card],
      next: null,
    }

    expect(parseResponse(Wallet, payload)).toEqual({ items: [card, card] })
    // Сам ответ не трогаем: им может пользоваться кто-то ещё.
    expect(payload.items[0]).toHaveProperty('partner', false)
  })

  it('один из видов ответа — тоже', () => {
    const Either = z.union([
      z.object({ kind: z.literal('a'), n: z.number() }).strict(),
      z.object({ kind: z.literal('b'), s: z.string() }).strict(),
    ])

    expect(parseResponse(Either, { kind: 'b', s: 'x', extra: 1 })).toEqual({ kind: 'b', s: 'x' })
  })

  it('ПРОПАВШЕЕ ПОЛЕ — ПО-ПРЕЖНЕМУ ОШИБКА, ДАЖЕ РЯДОМ С НЕЗНАКОМЫМ', () => {
    expect(() => parseResponse(Wallet, { items: [{ tier: { id: 1 }, partner: true }] })).toThrow(
      z.ZodError,
    )
    expect(() => parseResponse(Wallet, { items: 'нет' })).toThrow(z.ZodError)
  })
})
