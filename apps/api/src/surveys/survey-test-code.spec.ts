import { giftStartPrefix } from '@positive/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resetEnvCache } from '../common/config/env'

import { looksLikeTestCode, readTestCode, surveyTestCode } from './survey-test-code'

const VENUE = '3f6c8a52-6b1e-4d8f-9c2a-7e5b4d3c2a10'
const NOW = new Date('2026-12-26T10:00:00Z')

describe('ссылка «Отправить себе на пробу»', () => {
  beforeEach(() => {
    vi.stubEnv('ACCESS_TOKEN_SECRET', 'secret-for-tests-only-0123456789abcdef')
    resetEnvCache()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    resetEnvCache()
  })

  it('свой код узнаёт и читает', () => {
    const { code } = surveyTestCode(VENUE, VENUE, NOW)

    expect(looksLikeTestCode(code)).toBe(true)
    expect(readTestCode(code, NOW)).toEqual({ tenantId: VENUE, surveyId: VENUE })
  })

  it('подарок той же длины не забирает: бот ответил бы гостю «ссылка на пробу устарела»', () => {
    const gift = `${giftStartPrefix(VENUE)}AbCdEfGhIjKlMnOpQrStUv`

    expect(gift).toHaveLength(64)
    expect(looksLikeTestCode(gift)).toBe(false)
    expect(looksLikeTestCode('короткий')).toBe(false)
    expect(looksLikeTestCode(null)).toBe(false)
  })
})
