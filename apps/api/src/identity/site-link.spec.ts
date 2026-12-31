import { describe, expect, it } from 'vitest'

import {
  newSiteLinkCode,
  newSiteLinkMark,
  newSiteLinkPollToken,
  siteLinkUrl,
  WindowCounter,
} from './site-link'

describe('привязка заказа на сайте: чистые правила', () => {
  it('код — 22 знака base64url и влезает в параметр Telegram вместе с l_', () => {
    const code = newSiteLinkCode()
    expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(`l_${code}`.length).toBeLessThanOrEqual(64)
    expect(newSiteLinkCode()).not.toBe(code)
    expect(newSiteLinkPollToken()).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('знак сверки — буква без похожих на цифры и цифра 2–9', () => {
    for (let i = 0; i < 200; i += 1) expect(newSiteLinkMark()).toMatch(/^[ACEFHJKMNPRTXY][2-9]$/)
  })

  it('ссылка — только на https-адрес карты, без двойной косой', () => {
    expect(siteLinkUrl('https://card.test/', 'abc')).toBe('https://card.test/l/abc')
    expect(siteLinkUrl('', 'abc')).toBeNull()
    expect(siteLinkUrl('http://card.test', 'abc')).toBeNull()
  })

  it('счётчик: потолок в окне, после окна снова можно', () => {
    const c = new WindowCounter(2, 1000)
    expect(c.take('a', 0)).toBe(true)
    expect(c.take('a', 10)).toBe(true)
    expect(c.take('a', 20)).toBe(false)
    expect(c.take('b', 20)).toBe(true)
    expect(c.take('a', 1500)).toBe(true)
  })

  it('счётчик не растёт без края при потоке с разных адресов', () => {
    const c = new WindowCounter(5, 60_000, 100)
    for (let i = 0; i < 1000; i += 1) c.take(`ip-${i}`, i)
    expect((c as unknown as { hits: Map<string, number[]> }).hits.size).toBeLessThanOrEqual(100)
  })
})
