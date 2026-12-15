import { randomUUID } from 'node:crypto'

import jwt from 'jsonwebtoken'
import { describe, expect, it } from 'vitest'

import {
  POS_TICKET_AUDIENCE,
  POS_TICKET_ISSUER,
  PosTicketError,
  peekMerchant,
  posTicketKey,
  verifyPosTicket,
} from './pos-ticket'

const TICKET_SECRET = 'ticket-secret-for-unit-tests-only-0123456789'
const LINK_SECRET = 'link-secret-of-the-venue'
const KEY = posTicketKey(TICKET_SECRET, LINK_SECRET)

const sign = (
  claims: Record<string, unknown> = {},
  options: jwt.SignOptions = {},
  key: string = KEY,
): string =>
  jwt.sign(
    {
      sub: 'pos-user-1',
      email: 'Owner@Kefir.Example',
      mid: 'merchant-1',
      vid: 'venue-1',
      ...claims,
    },
    key,
    {
      algorithm: 'HS256',
      issuer: POS_TICKET_ISSUER,
      audience: POS_TICKET_AUDIENCE,
      expiresIn: 60,
      jwtid: randomUUID(),
      ...options,
    },
  )

describe('Билет входа из POSik', () => {
  it('верный билет отдаёт человека, связку и точку; почта — в нижнем регистре', () => {
    const claims = verifyPosTicket(sign(), KEY)

    expect(claims).toMatchObject({
      posUserId: 'pos-user-1',
      email: 'owner@kefir.example',
      merchantId: 'merchant-1',
      posVenueId: 'venue-1',
    })
  })

  it('связку видно до проверки подписи — по ней ищется ключ', () => {
    expect(peekMerchant(sign())).toBe('merchant-1')
    expect(peekMerchant('не билет')).toBeNull()
  })

  it('просроченный билет не принимается', () => {
    const ticket = sign()
    expect(() => verifyPosTicket(ticket, KEY, Date.now() + 2 * 60_000)).toThrow(PosTicketError)
  })

  it('билет со сроком больше минуты не принимается даже с верной подписью', () => {
    expect(() => verifyPosTicket(sign({}, { expiresIn: 3600 }), KEY)).toThrow(/длиннее минуты/)
  })

  it('чужая подпись: только общий секрет, только ключ связки, ключ другой связки', () => {
    for (const key of [TICKET_SECRET, LINK_SECRET, posTicketKey(TICKET_SECRET, 'другая-связка')]) {
      expect(() => verifyPosTicket(sign({}, {}, key), KEY)).toThrow(PosTicketError)
    }
  })

  it('чужой адресат или издатель не принимается', () => {
    expect(() => verifyPosTicket(sign({}, { audience: 'positive-guest' }), KEY)).toThrow(
      PosTicketError,
    )
    expect(() => verifyPosTicket(sign({}, { issuer: 'someone' }), KEY)).toThrow(PosTicketError)
  })

  it('без jti или с jti не в виде uuid — отказ: повтор ловится по нему', () => {
    expect(() => verifyPosTicket(sign({}, { jwtid: 'abc' }), KEY)).toThrow(/jti/)
  })

  it('алгоритм none не проходит', () => {
    const unsigned = jwt.sign({ sub: 'x', email: 'a@b.c', mid: 'merchant-1', vid: 'v' }, '', {
      algorithm: 'none',
      issuer: POS_TICKET_ISSUER,
      audience: POS_TICKET_AUDIENCE,
      expiresIn: 60,
      jwtid: randomUUID(),
    })
    expect(() => verifyPosTicket(unsigned, KEY)).toThrow(PosTicketError)
  })
})
