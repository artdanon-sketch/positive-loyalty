import { describe, expect, it } from 'vitest'

import { decodeTelegramStart, encodeTelegramStart } from './telegram-start.js'

const VENUE = '33333333-3333-4333-8333-333333333333'

describe('Ссылка в заведение для мини-приложения Telegram', () => {
  it('источник и приглашение переживают круг «собрать → разобрать»', () => {
    const channel = { kind: 'channel', tenantId: VENUE, code: 'TBR2K7QX' } as const
    const referral = { kind: 'referral', tenantId: VENUE, code: '7KQ2MX4P' } as const

    expect(encodeTelegramStart(channel)).toBe(`${VENUE}_src_TBR2K7QX`)
    expect(decodeTelegramStart(encodeTelegramStart(channel))).toEqual(channel)
    expect(decodeTelegramStart(encodeTelegramStart(referral))).toEqual(referral)
  })

  it('УКЛАДЫВАЕТСЯ В АЛФАВИТ И ДЛИНУ start_param — иначе Telegram откроет бота без параметра', () => {
    const param = encodeTelegramStart({ kind: 'channel', tenantId: VENUE, code: 'tbr2k7qx' })

    expect(param).toMatch(/^[A-Za-z0-9_-]{1,512}$/)
  })

  it('чужой или битый параметр не принимается', () => {
    for (const bad of [
      null,
      undefined,
      '',
      'promo',
      `${VENUE}_src`,
      `${VENUE}_vip_TBR2K7QX`,
      `kata_src_TBR2K7QX`,
      `${VENUE}_src_IO01LLLL`,
    ]) {
      expect(decodeTelegramStart(bad)).toBeNull()
    }
  })
})
