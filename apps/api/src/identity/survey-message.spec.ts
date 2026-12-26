import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resetEnvCache } from '../common/config/env'
import type { SurveyStep } from '../surveys/survey-step'
import { readTestCode, surveyTestCode } from '../surveys/survey-test-code'

import { readSurveyButton, surveyMessage } from './survey-message'

const SURVEY = '0b9a7c1e-4a53-4a2f-9d0e-0f4a6c1f2b3d'
const TENANT = '5d1f2a3b-0c4d-4e5f-8a6b-7c8d9e0f1a2b'

const step: SurveyStep = {
  outcome: 'NEXT',
  guestId: 'g',
  responseId: null,
  tenantId: TENANT,
  sourceLocale: 'ru',
  locales: ['ru'],
  question: {
    position: 0,
    kind: 'MULTI',
    allowOwn: true,
    texts: { ru: 'Вкусно 😋?' },
    options: [{ id: 999, texts: { ru: 'Да' } }],
  },
  total: 2,
  gift: null,
  canGoOn: false,
}

describe('Опрос: сообщение', () => {
  it('данные каждой кнопки укладываются в 64 байта Telegram и читаются обратно', () => {
    const { keyboard = [] } = surveyMessage({
      surveyId: SURVEY,
      slot: 'TEST',
      step,
      voice: { venue: 'Kefir', locale: 'ru', gift: null, limit: null },
      marks: [999],
      withoutGift: false,
      card: null,
    })
    const data = keyboard.flat().map((button) => ('data' in button ? button.data : ''))

    expect(data).toHaveLength(4)
    for (const item of data) {
      expect(Buffer.byteLength(item)).toBeLessThanOrEqual(64)
      expect(readSurveyButton(item)).toMatchObject({ slot: 'TEST', surveyId: SURVEY, position: 0 })
    }
  })

  it('жирный — ровно вопрос, даже со смайликом', () => {
    const { text, bold = [] } = surveyMessage({
      surveyId: SURVEY,
      slot: 'LIVE',
      step,
      voice: { venue: 'Kefir', locale: 'ru', gift: null, limit: null },
      marks: [],
      withoutGift: false,
      card: null,
    })
    expect(bold.map(({ offset, length }) => text.slice(offset, offset + length))).toEqual([
      'Kefir',
      'Вкусно 😋?',
    ])
  })
})

describe('Код ссылки на пробу', () => {
  const now = new Date('2026-12-26T10:59:00Z')

  beforeEach(() => {
    vi.stubEnv('ACCESS_TOKEN_SECRET', 'x'.repeat(40))
    resetEnvCache()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    resetEnvCache()
  })

  it('64 знака; живёт до конца следующего часа; подделку не принимает', () => {
    const { code, expiresAt } = surveyTestCode(TENANT, SURVEY, now)

    expect(code).toMatch(/^[\w-]{64}$/)
    expect(readTestCode(code, now)).toEqual({ tenantId: TENANT, surveyId: SURVEY })
    expect(readTestCode(code, new Date(expiresAt.getTime() - 1))).not.toBeNull()
    expect(readTestCode(code, expiresAt)).toBeNull()
    expect(readTestCode(`B${code.slice(1)}`, now)).toBeNull()
  })
})
