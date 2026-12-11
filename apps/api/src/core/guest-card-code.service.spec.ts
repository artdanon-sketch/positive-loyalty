import { describe, expect, it } from 'vitest'

import { GuestCardCodeService } from './guest-card-code.service'

const GUEST = '00000000-0000-4000-8000-000000000001'
const TENANT = '10000000-0000-4000-8000-000000000001'

describe('GuestCardCodeService', () => {
  it('код живёт срок токена и продлевается, пока карта открыта', () => {
    const codes = new GuestCardCodeService()
    const code = codes.issue(GUEST, 300, 0)

    expect(code).toMatch(/^[1-9]\d{5}$/)
    expect(codes.issue(GUEST, 300, 200_000)).toBe(code)
    // Продлён от второго запроса: на 400-й секунде ещё жив.
    expect(codes.resolve(TENANT, code, 400_000)).toEqual({ kind: 'found', guestId: GUEST })
    expect(codes.resolve(TENANT, code, 501_000)).toEqual({ kind: 'missing' })
  })

  it('десять промахов заведения за десять минут — дальше отказ даже верному коду', () => {
    const codes = new GuestCardCodeService()
    const code = codes.issue(GUEST, 300, 0)
    const wrong = code === '100000' ? '100001' : '100000'

    for (let miss = 0; miss < 10; miss += 1) {
      expect(codes.resolve(TENANT, wrong, 1_000).kind).toBe('missing')
    }
    expect(codes.resolve(TENANT, code, 1_000).kind).toBe('limited')
    // Другое заведение чужие промахи не наказывают.
    expect(codes.resolve('other', code, 1_000).kind).toBe('found')
  })
})
