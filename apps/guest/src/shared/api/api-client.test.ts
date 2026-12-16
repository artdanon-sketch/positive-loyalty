import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { ContractError, parseAnswer } from './api-client'

const Card = z.object({ name: z.string() }).strict()
const Wallet = z.object({ points: z.number(), cards: z.array(Card) }).strict()

describe('Разбор ответа сервера', () => {
  it('НЕЗНАКОМЫЕ ПОЛЯ НЕ РОНЯЮТ ЭКРАН — НИ СВЕРХУ, НИ В ГЛУБИНЕ', () => {
    const answer = { points: 5, extra: 1, cards: [{ name: 'Kefir', partner: true, vip: null }] }

    expect(parseAnswer(Wallet, answer, 'GET /guest/wallet')).toEqual({
      points: 5,
      cards: [{ name: 'Kefir' }],
    })
    // Сам ответ не испорчен: его мог держать кэш.
    expect(answer.extra).toBe(1)
  })

  it('НЕ ХВАТАЕТ ПОЛЯ — ОШИБКА СБОРКИ, В НЕЙ МЕСТО, НО НЕ ЗНАЧЕНИЯ', () => {
    const answer = { points: 'секрет', extra: 1, cards: [{}] }
    const failure = (() => {
      try {
        parseAnswer(Wallet, answer, 'GET /guest/wallet')
      } catch (error) {
        return error
      }
    })()

    expect(failure).toBeInstanceOf(ContractError)
    expect((failure as ContractError).mismatch).toBe(
      'points: invalid_type; cards.0.name: invalid_type',
    )
    expect(String(failure)).not.toContain('секрет')
  })
})
