import { describe, expect, it } from 'vitest'

import { decodeGiftStart, giftStartPrefix, normalizeTelegramUsername } from './promo-recipient'
import { decodeTelegramStart } from './telegram-start'

const VENUE = '33333333-3333-4333-8333-333333333333'
const KEY = 'AbCdEfGhIjKlMnOpQrStUv'

describe('Ник Telegram', () => {
  it('ЛЮБАЯ ЗАПИСЬ — К ОДНОМУ ВИДУ', () => {
    for (const raw of [
      'ira_phuket',
      '@Ira_Phuket',
      ' t.me/ira_phuket ',
      'https://t.me/IRA_phuket?x=1',
    ]) {
      expect(normalizeTelegramUsername(raw)).toBe('ira_phuket')
    }
  })

  it('НЕ НИК — null: телефон, короткое, кириллица, ссылка-приглашение в группу', () => {
    for (const raw of [
      '',
      '@',
      'ira',
      '+66812345678',
      'Ирина',
      'ira phuket',
      't.me/+AbCd',
      '_ira_',
    ]) {
      expect(normalizeTelegramUsername(raw)).toBeNull()
    }
  })
})

describe('Приглашение в «Запустить»', () => {
  it('УКЛАДЫВАЕТСЯ В 64 ЗНАКА И ЧИТАЕТСЯ ОБРАТНО', () => {
    const start = `${giftStartPrefix(VENUE)}${KEY}`
    expect(start).toHaveLength(64)
    expect(decodeGiftStart(start)).toEqual({ tenantId: VENUE, key: KEY })
  })

  it('С ПРИГЛАШЕНИЕМ ДРУГА НЕ ПУТАЕТСЯ НИ В ОДНУ СТОРОНУ', () => {
    expect(decodeTelegramStart(`${giftStartPrefix(VENUE)}${KEY}`)).toBeNull()
    expect(decodeGiftStart(`${VENUE}_ref_7KQ2MX4P`)).toBeNull()
    for (const raw of [
      null,
      '',
      `${VENUE}_gift_short`,
      `x_gift_${KEY}`,
      `${VENUE}_gift_${KEY}_1`,
    ]) {
      expect(decodeGiftStart(raw)).toBeNull()
    }
  })
})
