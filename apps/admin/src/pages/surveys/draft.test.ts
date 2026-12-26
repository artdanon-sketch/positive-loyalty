import type { SurveyFormOptions } from '@positive/contracts'
import { describe, expect, it } from 'vitest'

import en from '../../shared/i18n/locales/en.json'
import { t } from '../../shared/i18n'
import type { TranslationKey } from '../../shared/i18n'
import {
  draftOf,
  inputOf,
  isTranslated,
  isUnwritten,
  maxCostOf,
  newDraft,
  problemsOf,
} from './draft'
import type { SurveyDraft } from './draft'
import { templateDraft, TEMPLATES } from './templates'

/** Черновик опроса: что сохранить можно, что мешает запустить и во сколько обойдётся. */

const KEFIR = '00000000-0000-4000-8000-0000000000a1'
const IZBA = '00000000-0000-4000-8000-0000000000b2'
const MORS = '00000000-0000-4000-8000-0000000000c3'
const CAKE = '00000000-0000-4000-8000-0000000000d4'

const venues: SurveyFormOptions['venues'] = [
  {
    tenantId: KEFIR,
    brandName: 'Kefir',
    certificates: [{ id: MORS, title: 'Морс', cost: 9_000, left: 50 }],
  },
  {
    tenantId: IZBA,
    brandName: 'Izba',
    certificates: [{ id: CAKE, title: 'Торт', cost: null, left: null }],
  },
]

const NOW = new Date('2026-12-26T10:00:00')

const ready = (patch: Partial<SurveyDraft> = {}): SurveyDraft => ({
  ...newDraft(
    'ru',
    [KEFIR],
    templateDraft('lunch', 'ru', (key: TranslationKey) => t(key)),
  ),
  endsAt: '2027-01-02T22:00',
  ...patch,
})

const codes = (draft: SurveyDraft): unknown[] =>
  problemsOf(draft, venues, NOW).map((problem) => [problem.step, problem.code])

describe('Черновик опроса', () => {
  it.each(TEMPLATES)('заготовка «%s» готова к запуску сразу на обоих языках', (template) => {
    for (const locale of ['ru', 'en'] as const) {
      const draft = ready({
        ...templateDraft(template, locale, (key) => t(key, locale)),
        sourceLocale: locale,
      })
      expect(codes(draft)).toEqual([])
      expect(JSON.stringify(inputOf(draft))).not.toContain('surveys.template')
    }
  })

  it('незнакомая заготовка — пустой опрос, а не ошибка', () => {
    expect(templateDraft('нет', 'ru', (key) => t(key))).toBeUndefined()
    expect(isUnwritten(newDraft('ru', [KEFIR]))).toBe(true)
  })

  it('пустые строки вариантов не уходят на сервер', () => {
    const [question] = ready().questions
    const draft = ready({
      questions: [
        {
          ...question!,
          kind: 'SINGLE',
          allowOwn: false,
          options: [
            { id: 1, texts: { ru: 'Да' } },
            { id: 2, texts: { ru: '  ' } },
          ],
        },
      ],
    })
    expect(inputOf(draft)?.questions[0]?.options).toHaveLength(1)
    expect(codes(draft)).toEqual([[1, 'OPTIONS_FEW']])
  })

  it('называет помеху на том шаге, где её исправить', () => {
    expect(codes(ready({ title: ' ' }))).toEqual([[1, 'TITLE']])
    expect(codes(ready({ endsAt: '2026-12-25T10:00' }))).toEqual([[2, 'END_TOO_SOON']])
    expect(codes(ready({ sendMode: 'AT', startsAt: '' }))).toEqual([[2, 'START_MISSING']])
    expect(codes(ready({ giftKind: 'POINTS', points: 'много', limit: '0' }))).toEqual([
      [3, 'POINTS'],
      [3, 'LIMIT'],
    ])
    expect(codes(ready({ giftKind: 'CERTIFICATE' }))).toEqual([[3, 'CERTIFICATE_MISSING']])
    expect(
      codes(ready({ giftKind: 'CERTIFICATE', certificates: { [KEFIR]: MORS }, limit: '51' })),
    ).toEqual([[3, 'CERTIFICATES_LEFT']])
  })

  it('не дороже: баллы и сертификат — по пределу, без цены — не ноль', () => {
    expect(maxCostOf(ready({ giftKind: 'POINTS', points: '50', limit: '200' }), venues)).toBe(
      1_000_000,
    )
    const certificates = { [KEFIR]: MORS, [IZBA]: CAKE }
    const gift = { giftKind: 'CERTIFICATE', limit: '10', certificates } as const
    expect(maxCostOf(ready(gift), venues)).toBe(90_000)
    expect(maxCostOf(ready({ ...gift, venueIds: [KEFIR, IZBA] }), venues)).toBeNull()
    expect(maxCostOf(ready(), venues)).toBeNull()
  })

  it('сертификат убранного заведения не уезжает вместе с опросом', () => {
    const draft = ready({
      giftKind: 'CERTIFICATE',
      certificates: { [KEFIR]: MORS, [IZBA]: CAKE },
    })
    expect(inputOf(draft)?.gift).toMatchObject({
      certificates: [{ tenantId: KEFIR, certificateId: MORS }],
    })
  })

  it('сохранённый опрос открывается тем же черновиком', () => {
    const draft = ready({ giftKind: 'POINTS', points: '50', limit: '200' })
    const input = inputOf(draft)!
    const opened = draftOf({
      ...input,
      id: MORS,
      status: 'DRAFT',
      version: 1,
      venues: [{ tenantId: KEFIR, brandName: 'Kefir' }],
      giftTitle: null,
      maxCost: null,
      createdAt: NOW.toISOString(),
      launchedAt: null,
      closedAt: null,
      counts: {
        willReceive: 0,
        sent: 0,
        started: 0,
        finished: 0,
        giftsIssued: 0,
        giftsPending: 0,
      },
      can: { edit: true, launch: true, stop: false, copy: true },
    })
    expect(inputOf(opened)).toEqual(input)
  })

  it('перевод полон, когда переведён каждый вопрос и вариант', () => {
    const draft = ready(templateDraft('menu', 'ru', (key) => t(key)))
    expect(isTranslated(draft, 'en')).toBe(false)
    expect(
      isTranslated(
        {
          ...draft,
          questions: draft.questions.map((question) => ({
            ...question,
            texts: { ...question.texts, en: 'What?' },
            options: question.options.map((option) => ({
              ...option,
              texts: { ...option.texts, en: 'Soup' },
            })),
          })),
        },
        'en',
      ),
    ).toBe(true)
  })

  it('у каждой помехи есть слова', () => {
    const found = Object.keys(en).filter((key) => key.startsWith('surveys.problem.'))
    expect(found).toHaveLength(14)
  })
})
