import { BadRequestException } from '@nestjs/common'
import { surveyLocales, SurveyOption, SurveyTexts } from '@positive/contracts'
import type { SurveyAnswerInput, SurveyLocale } from '@positive/contracts'
import { z } from 'zod'

import type { Prisma, SurveyGiftState, SurveyQuestion } from '../generated/prisma/client'

/**
 * Шаг опроса: что гостю показать и подходит ли его ответ. docs/02, раздел 5.22.
 * Чистые функции: ими живут и настоящие ответы, и проба сотрудника.
 */

export type SurveyOutcome =
  /** Ответ принят, дальше следующий вопрос. */
  | 'NEXT'
  /** Опрос пройден — сейчас или раньше. */
  | 'DONE'
  /** Повтор или старая кнопка: ничего не записано, показать текущий вопрос. */
  | 'STALE'
  /** Подарки разобрали. Ничего не записано; ответить без подарка — `withoutGift`. */
  | 'GIFTS_OVER'
  | 'DECLINED'
  | 'CLOSED'
  /** Гость в опрос не приглашён. */
  | 'NOT_FOUND'

export interface SurveyStep {
  readonly outcome: SurveyOutcome
  /** Карта, на которой гость сейчас: после слияния — не та, с которой он пришёл. */
  readonly guestId: string | null
  readonly responseId: string | null
  /** От имени какого заведения опрос пришёл — оно и дарит. */
  readonly tenantId: string | null
  readonly sourceLocale: SurveyLocale
  /** На какие языки опрос переведён целиком. */
  readonly locales: readonly SurveyLocale[]
  /** Текущий вопрос. null — отвечать больше не на что. */
  readonly question: {
    readonly position: number
    readonly kind: SurveyQuestion['kind']
    readonly allowOwn: boolean
    readonly texts: SurveyTexts
    readonly options: SurveyOption[]
  } | null
  readonly total: number
  readonly gift: {
    readonly state: SurveyGiftState
    /** null — подарок сертификатом. */
    readonly points: number | null
    /** Обещать ещё можно: место занято этим гостем или свободно. */
    readonly promised: boolean
  } | null
  /** Подарки кончились, но ответить всё равно можно. */
  readonly canGoOn: boolean
}

export const surveyInclude = {
  questions: { orderBy: { position: 'asc' } },
} satisfies Prisma.SurveyInclude

export type LoadedSurvey = Prisma.SurveyGetPayload<{ include: typeof surveyInclude }>

export const NOBODY: SurveyStep = {
  outcome: 'NOT_FOUND',
  guestId: null,
  responseId: null,
  tenantId: null,
  sourceLocale: 'ru',
  locales: [],
  question: null,
  total: 0,
  gift: null,
  canGoOn: false,
}

const Options = z.array(SurveyOption)

export const readQuestion = (question: SurveyQuestion) => ({
  position: question.position,
  kind: question.kind,
  allowOwn: question.allowOwn,
  texts: SurveyTexts.parse(question.texts),
  options: Options.parse(question.options),
})

/** На какие языки переведён опрос из базы. */
export const localesOf = (survey: LoadedSurvey): SurveyLocale[] =>
  surveyLocales(survey.questions.map(readQuestion))

/** Ответ подходит к вопросу — или отказ: кнопок с такими номерами мы не показывали. */
export const answerTo = (
  question: SurveyQuestion,
  input: SurveyAnswerInput,
): { optionIds: number[]; rating: number | null; text: string | null } => {
  const optionIds = [...new Set(input.optionIds ?? [])]
  const { rating = null, text = null } = input
  const known = Options.parse(question.options).map((option) => option.id)

  const fits =
    question.kind === 'RATING'
      ? rating !== null && optionIds.length === 0 && text === null
      : rating === null &&
        optionIds.every((id) => known.includes(id)) &&
        (text === null || question.allowOwn) &&
        (question.kind === 'SINGLE'
          ? optionIds.length + (text === null ? 0 : 1) === 1
          : optionIds.length > 0 || text !== null)

  if (!fits) {
    throw new BadRequestException({
      error: { code: 'VALIDATION_FAILED', message: 'Такого ответа у вопроса нет' },
    })
  }
  return { optionIds, rating, text }
}
