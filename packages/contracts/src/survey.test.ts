import { describe, expect, it } from 'vitest'

import {
  certificateCost,
  surveyMaxCost,
  surveyProblems,
  surveyText,
  SurveyQuestionDraft,
} from './survey.js'

const now = new Date('2026-12-26T05:00:00.000Z')
const venue = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
const neighbour = '3f2504e0-4f89-41d3-9a0c-0305e82c3302'

const ready: Parameters<typeof surveyProblems>[0] = {
  questions: [
    {
      kind: 'SINGLE',
      allowOwn: true,
      texts: { ru: 'Как обед?' },
      options: [{ id: 1, texts: { ru: 'Вкусно' } }],
    },
    { kind: 'RATING', allowOwn: false, texts: { ru: 'Оцените' }, options: [] },
  ],
  sourceLocale: 'ru',
  venueIds: [venue],
  audience: {},
  sendMode: 'NOW',
  startsAt: null,
  endsAt: '2026-12-27T05:00:00.000Z',
  gift: null,
}
const codes = (patch: Partial<typeof ready>) =>
  surveyProblems({ ...ready, ...patch }, now).map((problem) => problem.code)

describe('Можно ли запускать', () => {
  it('заполненный — можно; «свой ответ» считается вторым вариантом', () => {
    expect(codes({})).toEqual([])
  })

  it('пустое и просроченное — нельзя, и сказано где', () => {
    expect(codes({ questions: [] })).toEqual(['NO_QUESTIONS'])
    expect(codes({ endsAt: null })).toEqual(['END_MISSING'])
    expect(codes({ endsAt: now.toISOString() })).toEqual(['END_TOO_SOON'])
    expect(codes({ sendMode: 'AT' })).toEqual(['START_MISSING'])
    // Конец раньше начала, хотя оба в будущем.
    expect(codes({ sendMode: 'AT', startsAt: '2026-12-28T05:00:00.000Z' })).toEqual([
      'END_TOO_SOON',
    ])
    const [first] = ready.questions
    expect(
      surveyProblems(
        { ...ready, questions: [ready.questions[1]!, { ...first!, texts: { en: 'Hi' } }] },
        now,
      ),
    ).toEqual([{ code: 'QUESTION_EMPTY', question: 1 }])
    expect(codes({ questions: [{ ...first!, allowOwn: false }] })).toEqual(['OPTIONS_FEW'])
  })

  it('сертификат нужен от каждого заведения, а метка годится только для одного', () => {
    const gift = {
      kind: 'CERTIFICATE' as const,
      limit: 10,
      certificates: [{ tenantId: venue, certificateId: venue }],
    }
    expect(codes({ gift })).toEqual([])
    expect(codes({ gift, venueIds: [venue, neighbour] })).toEqual(['CERTIFICATE_MISSING'])
    expect(codes({ audience: { tag: venue }, venueIds: [venue, neighbour] })).toEqual([
      'TAG_NEEDS_ONE_VENUE',
    ])
  })
})

describe('Не дороже', () => {
  it('предел на самый дорогой подарок; цена не указана — неизвестно, а не ноль', () => {
    expect(surveyMaxCost(200, [5_000])).toBe(1_000_000)
    expect(surveyMaxCost(10, [5_000, 12_000])).toBe(120_000)
    expect(surveyMaxCost(10, [5_000, null])).toBeNull()
    expect(surveyMaxCost(10, [])).toBeNull()
  })

  it('процент без потолка и блюдо без цены — цена неизвестна', () => {
    expect(
      certificateCost({ kind: 'PERCENT_OFF', percent: 20, maxDiscount: null }, null),
    ).toBeNull()
    expect(certificateCost({ kind: 'FREE_ITEM', itemName: 'Борщ' }, null)).toBeNull()
    expect(certificateCost({ kind: 'FREE_ITEM', itemName: 'Борщ' }, 19_000)).toBe(19_000)
    expect(certificateCost({ kind: 'FIXED_OFF', amount: 10_000 }, null)).toBe(10_000)
  })
})

it('язык гостя, а нет перевода — исходный', () => {
  expect(surveyText({ ru: 'Да', en: 'Yes' }, 'en', 'ru')).toBe('Yes')
  expect(surveyText({ ru: 'Да', th: '' }, 'th', 'ru')).toBe('Да')
  expect(surveyText({ ru: 'Да' }, 'zh', 'ru')).toBe('Да')
})

it('номера вариантов не повторяются: по ним считаются итоги', () => {
  const option = { id: 1, texts: {} }
  const base = { kind: 'SINGLE', allowOwn: false, texts: {} }
  expect(SurveyQuestionDraft.safeParse({ ...base, options: [option, option] }).success).toBe(false)
})
