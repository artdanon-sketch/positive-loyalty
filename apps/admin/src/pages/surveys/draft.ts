import {
  BIRTHDAY_POINTS_MAX,
  SURVEY_GIFT_LIMIT_MAX,
  SURVEY_LOCALES,
  surveyMaxCost,
  surveyProblems,
} from '@positive/contracts'
import type {
  AdminSurvey,
  BroadcastAudience,
  CreateSurveyInput,
  SurveyFormOptions,
  SurveyGiftInput,
  SurveyGiftsOver,
  SurveyLocale,
  SurveyProblem,
  SurveyQuestionKind,
  SurveySendMode,
  SurveyTexts,
} from '@positive/contracts'

import { bahtToMinor } from '../../shared/format/baht-input'

/**
 * Черновик опроса на экране. docs/02, раздел 5.22.
 *
 * СОХРАНИТЬ МОЖНО НЕДОПИСАННЫЙ, ЗАПУСТИТЬ — НЕТ. «Можно ли запускать» решает та же
 * `surveyProblems`, что и на сервере; здесь к ней добавлено только то, что в запрос вообще
 * не влезет: пустое название, баллы буквами.
 */

export interface OptionDraft {
  readonly id: number
  readonly texts: SurveyTexts
}

export interface QuestionDraft {
  /** Для React: вопросы удаляют из середины. */
  readonly key: number
  readonly kind: SurveyQuestionKind
  readonly allowOwn: boolean
  readonly texts: SurveyTexts
  readonly options: readonly OptionDraft[]
}

export type GiftKind = 'NONE' | 'POINTS' | 'CERTIFICATE'

export interface SurveyDraft {
  readonly title: string
  readonly sourceLocale: SurveyLocale
  readonly questions: readonly QuestionDraft[]
  readonly venueIds: readonly string[]
  readonly audience: BroadcastAudience
  readonly sendMode: SurveySendMode
  /** Время — как в поле ввода: «2027-01-02T22:00» по часам устройства. */
  readonly startsAt: string
  readonly endsAt: string
  readonly giftKind: GiftKind
  readonly points: string
  readonly limit: string
  /** Сертификат каждого заведения. */
  readonly certificates: Readonly<Record<string, string>>
  readonly giftsOver: SurveyGiftsOver
}

export type SurveyStep = 1 | 2 | 3 | 4

type LocalProblem = 'TITLE' | 'VENUES' | 'POINTS' | 'LIMIT' | 'CERTIFICATES_LEFT'

export interface StepProblem {
  readonly step: SurveyStep
  readonly code: SurveyProblem | LocalProblem
  /** Номер вопроса с нуля. */
  readonly question?: number
}

type Venues = SurveyFormOptions['venues']

const two = (value: number): string => String(value).padStart(2, '0')

/** Момент → значение поля `datetime-local` по часам устройства. */
export const toLocalInput = (date: Date): string =>
  `${String(date.getFullYear())}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`

export const fromLocalInput = (value: string): string | null => {
  const date = new Date(value)
  return value === '' || Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Через столько-то дней в такой-то час: вечером заканчиваем, утром начинаем. */
export const inDays = (days: number, hour: number, now = new Date()): string =>
  toLocalInput(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour))

const ENDS_IN_DAYS = 7

export const emptyQuestion = (key: number): QuestionDraft => ({
  key,
  kind: 'SINGLE',
  allowOwn: false,
  texts: {},
  options: [
    { id: 1, texts: {} },
    { id: 2, texts: {} },
  ],
})

export const newDraft = (
  sourceLocale: SurveyLocale,
  venueIds: readonly string[],
  template: Partial<Pick<SurveyDraft, 'title' | 'questions'>> = {},
): SurveyDraft => ({
  title: '',
  sourceLocale,
  questions: [emptyQuestion(1)],
  venueIds,
  audience: {},
  sendMode: 'NOW',
  startsAt: '',
  endsAt: inDays(ENDS_IN_DAYS, 22),
  giftKind: 'NONE',
  points: '50',
  limit: '100',
  certificates: {},
  giftsOver: 'KEEP_ASKING',
  ...template,
})

export const draftOf = (survey: AdminSurvey): SurveyDraft => {
  const { gift } = survey
  const blank = newDraft(
    survey.sourceLocale,
    survey.venues.map((venue) => venue.tenantId),
  )

  return {
    ...blank,
    title: survey.title,
    questions: survey.questions.map((question, index) => ({ ...question, key: index + 1 })),
    audience: survey.audience,
    sendMode: survey.sendMode,
    startsAt: survey.startsAt === null ? '' : toLocalInput(new Date(survey.startsAt)),
    // Копия приходит без срока: старый уже прошёл.
    endsAt: survey.endsAt === null ? blank.endsAt : toLocalInput(new Date(survey.endsAt)),
    giftsOver: survey.giftsOver,
    ...(gift === null
      ? {}
      : gift.kind === 'POINTS'
        ? { giftKind: 'POINTS', points: String(gift.amount / 100), limit: String(gift.limit) }
        : {
            giftKind: 'CERTIFICATE',
            limit: String(gift.limit),
            certificates: Object.fromEntries(
              gift.certificates.map((item) => [item.tenantId, item.certificateId]),
            ),
          }),
  }
}

const isBlank = (texts: SurveyTexts): boolean =>
  SURVEY_LOCALES.every((locale) => (texts[locale] ?? '').trim() === '')

/** Ничего не написано ни на одном языке — исходный язык ещё можно сменить. */
export const isUnwritten = (draft: SurveyDraft): boolean =>
  draft.questions.every(
    (question) =>
      isBlank(question.texts) && question.options.every((option) => isBlank(option.texts)),
  )

/** Переведено ли всё написанное на этот язык. */
export const isTranslated = (draft: SurveyDraft, locale: SurveyLocale): boolean => {
  const done = (texts: SurveyTexts): boolean =>
    (texts[draft.sourceLocale] ?? '').trim() === '' || (texts[locale] ?? '').trim() !== ''

  return draft.questions.every(
    (question) =>
      done(question.texts) &&
      (question.kind === 'RATING' || question.options.every((option) => done(option.texts))),
  )
}

const whole = (value: string, max: number): number | null => {
  const trimmed = value.trim()
  const number = Number(trimmed)
  return /^\d{1,9}$/.test(trimmed) && number > 0 && number <= max ? number : null
}

export const limitOf = (draft: SurveyDraft): number | null =>
  whole(draft.limit, SURVEY_GIFT_LIMIT_MAX)

export const pointsOf = (draft: SurveyDraft): number | null => {
  const amount = bahtToMinor(draft.points)
  return amount === null || amount > BIRTHDAY_POINTS_MAX ? null : amount
}

const giftOf = (draft: SurveyDraft): SurveyGiftInput | null | undefined => {
  const limit = limitOf(draft)
  const amount = pointsOf(draft)

  if (draft.giftKind === 'NONE') {
    return null
  }
  if (limit === null || (draft.giftKind === 'POINTS' && amount === null)) {
    return undefined
  }
  return draft.giftKind === 'POINTS'
    ? { kind: 'POINTS', amount: amount ?? 0, limit }
    : {
        kind: 'CERTIFICATE',
        limit,
        certificates: draft.venueIds.flatMap((tenantId) => {
          const certificateId = draft.certificates[tenantId] ?? ''
          return certificateId === '' ? [] : [{ tenantId, certificateId }]
        }),
      }
}

/** Вопросы для сервера: пустые строки вариантов — это ещё не варианты. */
const questionsOf = (draft: SurveyDraft): CreateSurveyInput['questions'] =>
  draft.questions.map(({ kind, allowOwn, texts, options }) => ({
    kind,
    allowOwn: kind !== 'RATING' && allowOwn,
    texts,
    options: kind === 'RATING' ? [] : options.filter((option) => !isBlank(option.texts)),
  }))

/** Что уйдёт на сервер; null — сохранить нельзя даже черновиком (причина — в `problemsOf`). */
export const inputOf = (draft: SurveyDraft): CreateSurveyInput | null => {
  const gift = giftOf(draft)

  return draft.title.trim().length < 2 || draft.venueIds.length === 0 || gift === undefined
    ? null
    : {
        title: draft.title.trim(),
        sourceLocale: draft.sourceLocale,
        questions: questionsOf(draft),
        venueIds: [...draft.venueIds],
        audience: draft.audience,
        sendMode: draft.sendMode,
        startsAt: draft.sendMode === 'AT' ? fromLocalInput(draft.startsAt) : null,
        endsAt: fromLocalInput(draft.endsAt),
        gift,
        giftsOver: draft.giftsOver,
      }
}

const STEP_OF: Readonly<Record<SurveyProblem, SurveyStep>> = {
  NO_QUESTIONS: 1,
  QUESTION_EMPTY: 1,
  OPTIONS_FEW: 1,
  OPTION_EMPTY: 1,
  START_MISSING: 2,
  END_MISSING: 2,
  END_TOO_SOON: 2,
  TAG_NEEDS_ONE_VENUE: 2,
  CERTIFICATE_MISSING: 3,
}

/** Сертификаты, выбранные в черновике: у каждого заведения свой. */
export const chosenCertificates = (
  draft: SurveyDraft,
  venues: Venues,
): Venues[number]['certificates'] =>
  draft.venueIds.flatMap(
    (id) =>
      venues
        .find((venue) => venue.tenantId === id)
        ?.certificates.filter((item) => item.id === draft.certificates[id]) ?? [],
  )

/** Что мешает запустить — по шагам, в порядке экрана. */
export const problemsOf = (
  draft: SurveyDraft,
  venues: Venues,
  now: Date,
): readonly StepProblem[] => {
  const problems: StepProblem[] = []
  const limit = limitOf(draft)

  if (draft.title.trim().length < 2) problems.push({ step: 1, code: 'TITLE' })
  if (draft.venueIds.length === 0) problems.push({ step: 2, code: 'VENUES' })

  problems.push(
    ...surveyProblems(
      {
        questions: questionsOf(draft),
        sourceLocale: draft.sourceLocale,
        venueIds: [...draft.venueIds],
        audience: draft.audience,
        sendMode: draft.sendMode,
        startsAt: fromLocalInput(draft.startsAt),
        endsAt: fromLocalInput(draft.endsAt),
        gift: giftOf(draft) ?? null,
      },
      now,
    ).map((problem) => ({ ...problem, step: STEP_OF[problem.code] })),
  )

  if (draft.giftKind === 'POINTS' && pointsOf(draft) === null) {
    problems.push({ step: 3, code: 'POINTS' })
  }
  if (draft.giftKind !== 'NONE' && limit === null) problems.push({ step: 3, code: 'LIMIT' })
  if (
    draft.giftKind === 'CERTIFICATE' &&
    chosenCertificates(draft, venues).some((item) => item.left !== null && item.left < (limit ?? 0))
  ) {
    problems.push({ step: 3, code: 'CERTIFICATES_LEFT' })
  }

  return problems.sort((a, b) => a.step - b.step)
}

/** Не дороже, в минорных единицах. null — цена не указана или подарок ещё не выбран. */
export const maxCostOf = (draft: SurveyDraft, venues: Venues): number | null => {
  const limit = limitOf(draft)
  if (limit === null || draft.giftKind === 'NONE') {
    return null
  }
  if (draft.giftKind === 'POINTS') {
    return surveyMaxCost(limit, [pointsOf(draft)])
  }
  const chosen = chosenCertificates(draft, venues)
  return chosen.length < draft.venueIds.length
    ? null
    : surveyMaxCost(
        limit,
        chosen.map((item) => item.cost),
      )
}
