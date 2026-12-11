import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  CARD_CODE_BUTTON,
  CARD_CODE_NOT_FOUND,
  LOOKUP_INPUT_INVALID,
  PHONE_NOT_FOUND,
} from './guest-lookup-messages'

const guestRu = JSON.parse(
  readFileSync(join(__dirname, '../../../guest/src/shared/i18n/locales/ru.json'), 'utf8'),
) as Record<string, string>

describe('Слова кассиру о коде карты (круг 2, В8)', () => {
  it('кнопка называется так же, как на карте гостя', () => {
    expect(guestRu['card.qr.showCode']).toContain(CARD_CODE_BUTTON)
  })

  it('каждый отказ называет эту кнопку', () => {
    for (const message of [LOOKUP_INPUT_INVALID, PHONE_NOT_FOUND, CARD_CODE_NOT_FOUND]) {
      expect(message).toContain(`«${CARD_CODE_BUTTON}»`)
    }
  })
})
