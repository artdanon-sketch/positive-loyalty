import { describe, expect, it } from 'vitest'

import { SURVEY_LOCALES } from './survey.js'
import {
  surveyInviteText,
  surveyPoints,
  surveyQuestionText,
  surveyThanksText,
} from './survey-text.js'

describe('Слова опроса для гостя', () => {
  it('склоняет баллы и вопросы', () => {
    expect([100, 300, 5_000, 150].map((amount) => surveyPoints(amount, 'ru'))).toEqual([
      '1 балл',
      '3 балла',
      '50 баллов',
      '1,5 балла',
    ])
    expect(
      surveyInviteText(
        { venue: 'Kefir', questions: 3, gift: { kind: 'POINTS', amount: 5_000 } },
        'ru',
      ),
    ).toBe('Kefir\nОтветьте на 3 вопроса и получите 50 баллов. Это ฿50 скидки.')
    expect(surveyInviteText({ venue: 'Kefir', questions: 1, gift: null }, 'ru')).toBe(
      'Kefir\nОтветьте на 1 вопрос, это быстро.',
    )
  })

  it('номер вопроса — для человека, с единицы', () => {
    expect(
      surveyQuestionText({ text: 'Как вам обед?', kind: 'RATING', position: 0, total: 3 }, 'ru'),
    ).toBe('Вопрос 1 из 3\nКак вам обед? 1 — плохо, 5 — отлично.')
  })

  it.each(SURVEY_LOCALES)('%s: без подарка ничего не обещает', (locale) => {
    expect(surveyThanksText({ venue: 'Kefir', gift: null }, locale)).not.toMatch(/Kefir|\n/)
    expect(
      surveyThanksText({ venue: 'Kefir', gift: { kind: 'CERTIFICATE', title: 'Морс' } }, locale),
    ).toMatch(/Kefir: Морс/)
  })
})
