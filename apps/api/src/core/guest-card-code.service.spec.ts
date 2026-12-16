import { describe, expect, it } from 'vitest'

import {
  CARD_CODE_MAX_LIFETIME_MS,
  GuestCardCodeService,
  REPEAT_WINDOW_MS,
} from './guest-card-code.service'

const GUEST = '00000000-0000-4000-8000-000000000001'
const TENANT = '10000000-0000-4000-8000-000000000001'
const OTHER = '10000000-0000-4000-8000-000000000002'

describe('GuestCardCodeService', () => {
  it('код живёт срок токена и продлевается, пока карта открыта', () => {
    const codes = new GuestCardCodeService()
    const code = codes.issue(GUEST, 300, 0)

    expect(code).toMatch(/^[1-9]\d{5}$/)
    expect(codes.issue(GUEST, 300, 200_000)).toBe(code)
    // Продлён от второго запроса: на 400-й секунде ещё жив, на 501-й — нет.
    expect(codes.resolve(TENANT, code, 501_000)).toEqual({ kind: 'missing' })
  })

  it('продлевается не дольше десяти минут с выдачи — дальше новый код', () => {
    const codes = new GuestCardCodeService()
    const code = codes.issue(GUEST, 300, 0)
    codes.issue(GUEST, 300, 280_000)
    codes.issue(GUEST, 300, 560_000)

    expect(codes.resolve(TENANT, code, CARD_CODE_MAX_LIFETIME_MS + 1).kind).toBe('missing')
    expect(codes.issue(GUEST, 300, CARD_CODE_MAX_LIFETIME_MS + 2)).not.toBe(code)
  })

  it('код одноразовый: после находки соседу не годится, а своему — тот же гость до конца срока', () => {
    const codes = new GuestCardCodeService()
    const code = codes.issue(GUEST, 300, 0)

    expect(codes.resolve(TENANT, code, 1_000)).toEqual({
      kind: 'found',
      guestId: GUEST,
      repeat: false,
    })
    // Круг 2, В7: кассир нажал «Найти» ещё раз — гость тот же, это не новая находка.
    expect(codes.resolve(TENANT, code, 2_000)).toEqual({
      kind: 'found',
      guestId: GUEST,
      repeat: true,
    })
    expect(codes.resolve(OTHER, code, 2_000).kind).toBe('missing')
    // Повтор — только две минуты с первой находки, хотя код живёт до 300-й секунды
    // (ревью круга 2, Ж2).
    expect(codes.resolve(TENANT, code, 1_000 + REPEAT_WINDOW_MS).kind).toBe('found')
    expect(codes.resolve(TENANT, code, 2_000 + REPEAT_WINDOW_MS).kind).toBe('missing')
  })

  it('после находки карта получает новый код, а старый не уносит его с собой', () => {
    const codes = new GuestCardCodeService()
    const used = codes.issue(GUEST, 300, 0)
    codes.resolve(TENANT, used, 1_000)

    const fresh = codes.issue(GUEST, 300, 2_000)
    expect(fresh).not.toBe(used)
    // Старый истёк и вычищен — новый у гостя остался тем же.
    expect(codes.issue(GUEST, 300, 300_500)).toBe(fresh)
  })

  it('тридцать промахов заведения — отказ ему, соседа это не запирает', () => {
    const codes = new GuestCardCodeService()
    const code = codes.issue(GUEST, 300, 0)
    const wrong = code === '100000' ? '100001' : '100000'

    for (let miss = 0; miss < 30; miss += 1) {
      expect(codes.resolve(TENANT, wrong, 1_000).kind).toBe('missing')
    }
    expect(codes.resolve(TENANT, code, 1_000).kind).toBe('limited')
    expect(codes.resolve(OTHER, code, 1_000).kind).toBe('found')
  })

  it('общий потолок: перебор с многих заведений упирается в 200 промахов на весь API, честную кассу не запирает', () => {
    const codes = new GuestCardCodeService()
    const code = codes.issue(GUEST, 300, 0)
    const wrong = code === '100000' ? '100001' : '100000'

    for (let miss = 0; miss < 200; miss += 1) {
      codes.resolve(`tenant-${String(miss % 10)}`, wrong, 1_000)
    }
    // Перебирающие заведения упёрлись в общий потолок…
    expect(codes.resolve('tenant-1', code, 1_000).kind).toBe('limited')
    // …а касса, у которой первый же ввод верный, чужим перебором не заперта.
    expect(codes.resolve('fresh-tenant', code, 1_000).kind).toBe('found')
  })

  it('СРОК — НАСТОЯЩИЙ; ПОД КОНЕЦ ЖИЗНИ НОВЫЙ КОД, А ПРЕЖНИЙ ДОЖИВАЕТ', () => {
    const codes = new GuestCardCodeService()
    const start = 1_000_000
    const first = codes.issue('guest-1', 300, start)
    expect(codes.secondsLeft(first, start)).toBe(300)

    // Карта открыта восемь минут: срок упирается в десятую, а не «ещё пять».
    const at8 = start + 8 * 60_000
    for (let at = start; at <= at8; at += 120_000) codes.issue('guest-1', 300, at)
    expect(codes.secondsLeft(first, at8)).toBe(120)

    const late = start + 9 * 60_000 + 10_000
    const second = codes.issue('guest-1', 300, late)
    expect(second).not.toBe(first)
    expect(codes.secondsLeft(second, late)).toBe(300)
    expect(codes.resolve('venue', first, late)).toMatchObject({ kind: 'found' })
    // Находка по прежнему не отбирает у гостя новый.
    expect(codes.issue('guest-1', 300, late)).toBe(second)
  })
})
