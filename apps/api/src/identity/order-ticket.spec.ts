import { describe, expect, it } from 'vitest'

import { hashSecret } from '../common/crypto/hash-secret'
import { newSiteKey, siteKeyFrom } from '../integrations/site-key'

import { newOrderTicket, withOrderTicket } from './order-ticket'

describe('секреты «Заказать» из приложения', () => {
  it('билет — 32 случайных байта base64url, каждый раз новый', () => {
    const ticket = newOrderTicket()
    expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(newOrderTicket()).not.toBe(ticket)
  })

  it('хеш — SHA-256 hex, сам секрет в нём не виден', () => {
    const ticket = newOrderTicket()
    expect(hashSecret(ticket)).toMatch(/^[0-9a-f]{64}$/)
    expect(hashSecret(ticket)).toBe(hashSecret(ticket))
    expect(hashSecret(ticket)).not.toContain(ticket)
  })

  it('билет во фрагменте адреса; прежний фрагмент, путь и параметры целы', () => {
    expect(withOrderTicket('https://kefir.asia', 'abc')).toBe('https://kefir.asia/#lt=abc')
    expect(withOrderTicket('https://thainuki.asia/menu?x=1#dish=12', 'abc')).toBe(
      'https://thainuki.asia/menu?x=1#dish=12&lt=abc',
    )
  })

  it('ключ сайта берётся только из «Bearer plsk_…» правильной длины', () => {
    const key = newSiteKey()
    expect(siteKeyFrom(`Bearer ${key}`)).toBe(key)
    expect(siteKeyFrom(undefined)).toBeNull()
    expect(siteKeyFrom(key)).toBeNull()
    expect(siteKeyFrom(`Basic ${key}`)).toBeNull()
    expect(siteKeyFrom(`bearer  ${key}`)).toBe(key)
    expect(siteKeyFrom(`Bearer ${key}x`)).toBeNull()
    expect(siteKeyFrom('Bearer plsk_short')).toBeNull()
  })
})
