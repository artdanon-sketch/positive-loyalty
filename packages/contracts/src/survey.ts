import { z } from 'zod'

import { BIRTHDAY_POINTS_MAX } from './birthday.js'
import { BroadcastAudience } from './broadcast.js'
import type { GiftValue } from './offer-rules.js'

/**
 * Опросы гостей с подарком. docs/02, раздел 5.22.
 *
 * ЧЕРНОВИК ХРАНИТСЯ НЕДОПИСАННЫМ. Менеджер может сохранить опрос без вариантов и срока,
 * поэтому схема сохранения проверяет только форму, а «можно ли запускать» решает
 * `surveyProblems` — одна функция для экрана и для сервера.
 *
 * ЦЕНА — ПО ПРЕДЕЛУ, А НЕ ПО ПРОГНОЗУ: предел × самый дорогой подарок. Стоимость
 * сертификата неизвестна — цены нет (null), а не ноль.
 */

export const SURVEY_QUESTIONS_MAX = 5
export const SURVEY_OPTIONS_MAX = 10
export const SURVEY_TITLE_MAX = 60
export const SURVEY_TEXT_MAX = 300
export const SURVEY_OPTION_MAX = 60
export const SURVEY_OWN_ANSWER_MAX = 500
export const SURVEY_GIFT_LIMIT_MAX = 100_000
/** Место под подарок держится столько после первого ответа — и столько же дают дописать после конца. */
export const SURVEY_HOLD_MS = 24 * 60 * 60 * 1000

export const SURVEY_LOCALES = ['ru', 'en', 'th'] as const
export const SurveyLocale = z.enum(SURVEY_LOCALES)
export type SurveyLocale = z.infer<typeof SurveyLocale>

const textsUpTo = (max: number) =>
  z
    .object({
      ru: z.string().trim().max(max).optional(),
      en: z.string().trim().max(max).optional(),
      th: z.string().trim().max(max).optional(),
    })
    .strict()

export const SurveyTexts = textsUpTo(SURVEY_TEXT_MAX)
export type SurveyTexts = z.infer<typeof SurveyTexts>

/** Язык гостя, если перевод есть, иначе исходный. */
export const surveyText = (texts: SurveyTexts, locale: string, source: SurveyLocale): string => {
  const own = SURVEY_LOCALES.find((item) => item === locale)
  return (own === undefined ? '' : (texts[own] ?? '')) || (texts[source] ?? '')
}

/** Язык слов вокруг опроса: незнакомый — английский, китайскому гостю он понятнее русского. */
export const surveyLocale = (locale: string): SurveyLocale =>
  SURVEY_LOCALES.find((item) => locale.startsWith(item)) ?? 'en'

/** На какие языки опрос переведён целиком: половина вопросов на чужом — хуже исходного. */
export const surveyLocales = (
  questions: ReadonlyArray<{
    readonly texts: SurveyTexts
    readonly options: ReadonlyArray<{ readonly texts: SurveyTexts }>
  }>,
): SurveyLocale[] =>
  SURVEY_LOCALES.filter((locale) =>
    questions.every((question) =>
      [question, ...question.options].every((item) => (item.texts[locale] ?? '') !== ''),
    ),
  )

export const SurveyOption = z
  .object({
    /** Постоянный номер: перевод и перестановка не меняют смысл уже данного ответа. */
    id: z.number().int().min(1).max(999),
    texts: textsUpTo(SURVEY_OPTION_MAX),
  })
  .strict()
export type SurveyOption = z.infer<typeof SurveyOption>

export const SurveyQuestionKind = z.enum(['SINGLE', 'MULTI', 'RATING'])
export type SurveyQuestionKind = z.infer<typeof SurveyQuestionKind>

export const SurveyQuestionDraft = z
  .object({
    kind: SurveyQuestionKind,
    /** «Свой ответ» текстом. У оценки его нет. */
    allowOwn: z.boolean(),
    texts: SurveyTexts,
    options: z
      .array(SurveyOption)
      .max(SURVEY_OPTIONS_MAX)
      .refine((items) => new Set(items.map((item) => item.id)).size === items.length, {
        error: 'Номера вариантов повторяются',
      }),
  })
  .strict()
export type SurveyQuestionDraft = z.infer<typeof SurveyQuestionDraft>

/** Подарок. Сертификат у каждого заведения свой: дарит то, от чьего имени пришёл опрос. */
export const SurveyGiftInput = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('POINTS'),
      /** Баллы одному гостю, в минорных единицах. */
      amount: z.number().int().positive().max(BIRTHDAY_POINTS_MAX),
      limit: z.number().int().positive().max(SURVEY_GIFT_LIMIT_MAX),
    })
    .strict(),
  z
    .object({
      kind: z.literal('CERTIFICATE'),
      certificates: z
        .array(z.object({ tenantId: z.uuid(), certificateId: z.uuid() }).strict())
        .max(100),
      limit: z.number().int().positive().max(SURVEY_GIFT_LIMIT_MAX),
    })
    .strict(),
])
export type SurveyGiftInput = z.infer<typeof SurveyGiftInput>

export const SurveyGiftsOver = z.enum(['KEEP_ASKING', 'FINISH'])
export type SurveyGiftsOver = z.infer<typeof SurveyGiftsOver>

/** «После чека» (AFTER_RECEIPT) в базе заведён, но отправлять его ещё нечем. */
export const SurveySendMode = z.enum(['NOW', 'AT'])
export type SurveySendMode = z.infer<typeof SurveySendMode>

const VenueIds = z
  .array(z.uuid())
  .min(1, 'Выберите заведение')
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length, { error: 'Заведение указано дважды' })

const surveyFields = {
  /** Для списка в бэк-офисе. Гость его не видит. */
  title: z.string().trim().min(2, 'Назовите опрос').max(SURVEY_TITLE_MAX),
  sourceLocale: SurveyLocale,
  questions: z.array(SurveyQuestionDraft).max(SURVEY_QUESTIONS_MAX),
  venueIds: VenueIds,
  audience: BroadcastAudience,
  sendMode: SurveySendMode,
  startsAt: z.iso.datetime().nullable(),
  endsAt: z.iso.datetime().nullable(),
  gift: SurveyGiftInput.nullable(),
  giftsOver: SurveyGiftsOver,
}

export const CreateSurveyInput = z.object(surveyFields).strict()
export type CreateSurveyInput = z.infer<typeof CreateSurveyInput>

/** `version` — та, что была на экране: чужую правку черновика молча не затираем. */
export const UpdateSurveyInput = z
  .object({ ...surveyFields, version: z.number().int().positive() })
  .strict()
export type UpdateSurveyInput = z.infer<typeof UpdateSurveyInput>

/** Владелец запускает ровно то, что видел: другая версия — другая цена. */
export const LaunchSurveyInput = z.object({ version: z.number().int().positive() }).strict()
export type LaunchSurveyInput = z.infer<typeof LaunchSurveyInput>

export const ExtendSurveyInput = z.object({ endsAt: z.iso.datetime() }).strict()
export type ExtendSurveyInput = z.infer<typeof ExtendSurveyInput>

export const SurveyPreviewInput = z
  .object({ venueIds: VenueIds, audience: BroadcastAudience, withGift: z.boolean() })
  .strict()
export type SurveyPreviewInput = z.infer<typeof SurveyPreviewInput>

const count = z.number().int().nonnegative()

/** Гости без повторов: в двух заведениях — один. */
export const SurveyPreview = z
  .object({
    found: count,
    willReceive: count,
    /** Уже получили свои четыре сообщения за месяц. Карточку в приложении увидят. */
    tired: count,
    /** Ни Telegram, ни уведомлений. */
    unreachable: count,
    /** Попросили не присылать опросы или остановили переписку. */
    optedOut: count,
    /** Контрольная группа: подарков не получает, поэтому опрос с подарком ей не шлём. */
    control: count,
  })
  .strict()
export type SurveyPreview = z.infer<typeof SurveyPreview>

export const SurveyStatus = z.enum(['DRAFT', 'SCHEDULED', 'RUNNING', 'STOPPED', 'FINISHED'])
export type SurveyStatus = z.infer<typeof SurveyStatus>

export const AdminSurvey = z
  .object({
    id: z.uuid(),
    title: z.string(),
    status: SurveyStatus,
    version: z.number().int().positive(),
    sourceLocale: SurveyLocale,
    questions: z.array(SurveyQuestionDraft),
    venues: z.array(z.object({ tenantId: z.uuid(), brandName: z.string() }).strict()),
    audience: BroadcastAudience,
    sendMode: SurveySendMode,
    startsAt: z.iso.datetime().nullable(),
    endsAt: z.iso.datetime().nullable(),
    gift: SurveyGiftInput.nullable(),
    /** Название подарка-сертификата; у заведений разные — через запятую. */
    giftTitle: z.string().nullable(),
    /** Не дороже, в минорных единицах. null — подарка нет или его цена не указана. */
    maxCost: count.nullable(),
    giftsOver: SurveyGiftsOver,
    createdAt: z.iso.datetime(),
    launchedAt: z.iso.datetime().nullable(),
    closedAt: z.iso.datetime().nullable(),
    /** Числа — только по заведениям, которые видит спрашивающий. */
    counts: z
      .object({
        /** Кому опрос предназначен и куда есть слать. */
        willReceive: count,
        sent: count,
        started: count,
        finished: count,
        giftsIssued: count,
        /** Ответили до конца, подарок ещё выдаётся. */
        giftsPending: count,
      })
      .strict(),
    /** Права уже посчитаны сервером. `copy` нет — в опросе есть и чужие заведения. */
    can: z
      .object({ edit: z.boolean(), launch: z.boolean(), stop: z.boolean(), copy: z.boolean() })
      .strict(),
  })
  .strict()
export type AdminSurvey = z.infer<typeof AdminSurvey>

export const AdminSurveysList = z.object({ items: z.array(AdminSurvey) }).strict()
export type AdminSurveysList = z.infer<typeof AdminSurveysList>

/** Из чего собирать опрос: заведения спрашивающего и их включённые сертификаты. */
export const SurveyFormOptions = z
  .object({
    venues: z.array(
      z
        .object({
          tenantId: z.uuid(),
          brandName: z.string(),
          certificates: z.array(
            z
              .object({
                id: z.uuid(),
                title: z.string(),
                /** Во сколько обходится один, в минорных единицах. null — не указано. */
                cost: count.nullable(),
                /** Сколько ещё можно выдать. null — без предела. */
                left: count.nullable(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
    canLaunch: z.boolean(),
  })
  .strict()
export type SurveyFormOptions = z.infer<typeof SurveyFormOptions>

export type SurveyProblem =
  | 'NO_QUESTIONS'
  | 'QUESTION_EMPTY'
  | 'OPTIONS_FEW'
  | 'OPTION_EMPTY'
  | 'START_MISSING'
  | 'END_MISSING'
  | 'END_TOO_SOON'
  | 'TAG_NEEDS_ONE_VENUE'
  | 'CERTIFICATE_MISSING'

/** Что мешает запустить. Первым — то, что на экране выше. `question` — номер с нуля. */
export const surveyProblems = (
  survey: Pick<
    CreateSurveyInput,
    | 'questions'
    | 'sourceLocale'
    | 'venueIds'
    | 'audience'
    | 'sendMode'
    | 'startsAt'
    | 'endsAt'
    | 'gift'
  >,
  now: Date,
): ReadonlyArray<{ readonly code: SurveyProblem; readonly question?: number }> => {
  const { questions, sourceLocale, gift } = survey
  const problems: Array<{ code: SurveyProblem; question?: number }> = []

  if (questions.length === 0) problems.push({ code: 'NO_QUESTIONS' })
  questions.forEach((item, question) => {
    if ((item.texts[sourceLocale] ?? '') === '') problems.push({ code: 'QUESTION_EMPTY', question })
    if (item.kind === 'RATING') return
    if (item.options.some((option) => (option.texts[sourceLocale] ?? '') === '')) {
      problems.push({ code: 'OPTION_EMPTY', question })
    }
    if (item.options.length + (item.allowOwn ? 1 : 0) < 2) {
      problems.push({ code: 'OPTIONS_FEW', question })
    }
  })

  // Метка своя у каждого заведения: в соседнем такой нет, и оно молча выпало бы.
  if (survey.audience.tag !== undefined && survey.venueIds.length > 1) {
    problems.push({ code: 'TAG_NEEDS_ONE_VENUE' })
  }

  const starts = survey.sendMode === 'AT' ? survey.startsAt : null
  if (survey.sendMode === 'AT' && starts === null) problems.push({ code: 'START_MISSING' })
  if (survey.endsAt === null) {
    problems.push({ code: 'END_MISSING' })
  } else if (
    Date.parse(survey.endsAt) <= Math.max(now.getTime(), starts === null ? 0 : Date.parse(starts))
  ) {
    problems.push({ code: 'END_TOO_SOON' })
  }

  if (
    gift?.kind === 'CERTIFICATE' &&
    survey.venueIds.some((id) => !gift.certificates.some((item) => item.tenantId === id))
  ) {
    problems.push({ code: 'CERTIFICATE_MISSING' })
  }

  return problems
}

/**
 * Во сколько обойдётся один сертификат. Блюдо — по цене витрины, процент — по потолку
 * скидки: без него скидка зависит от чека, и «не дороже» обещать нельзя.
 */
export const certificateCost = (value: GiftValue, itemPrice: number | null): number | null => {
  switch (value.kind) {
    case 'FIXED_OFF':
      return value.amount
    case 'PERCENT_OFF':
      return value.maxDiscount
    case 'FREE_ITEM':
      return itemPrice
  }
}

/** Не дороже чего обойдутся подарки. Дарят разные заведения — считаем по самому дорогому. */
export const surveyMaxCost = (
  limit: number,
  giftCosts: ReadonlyArray<number | null>,
): number | null =>
  giftCosts.length === 0 || giftCosts.some((cost) => cost === null)
    ? null
    : limit * Math.max(...giftCosts.map((cost) => cost ?? 0))

/** Ответ на один вопрос — от любого канала. */
export const SurveyAnswerInput = z
  .object({
    /** Номер вопроса с нуля, на который гость отвечает: старая кнопка отличается от текущей. */
    position: z
      .number()
      .int()
      .min(0)
      .max(SURVEY_QUESTIONS_MAX - 1),
    optionIds: z.array(z.number().int()).max(SURVEY_OPTIONS_MAX).optional(),
    rating: z.number().int().min(1).max(5).optional(),
    text: z.string().trim().min(1).max(SURVEY_OWN_ANSWER_MAX).optional(),
    /** Гость прочитал «подарки закончились» и согласился отвечать так. */
    withoutGift: z.boolean().optional(),
  })
  .strict()
export type SurveyAnswerInput = z.infer<typeof SurveyAnswerInput>

/** Ссылка «Отправить себе на пробу»: открывает бота, который пришлёт опрос открывшему. */
export const SurveyTestLink = z.object({ url: z.url(), expiresAt: z.iso.datetime() }).strict()
export type SurveyTestLink = z.infer<typeof SurveyTestLink>

/**
 * Опрос на карте гостя: что показать сейчас, уже на одном языке. docs/02, раздел 5.22.
 * Слова вокруг вопросов — `survey-text.ts` на языке `locale`.
 */
export const GuestSurvey = z
  .object({
    id: z.uuid(),
    /** От имени какого заведения опрос: оно и дарит. */
    tenantId: z.string(),
    venue: z.string(),
    locale: SurveyLocale,
    /** Ответ на нажатие; `STALE` — уже ответили в другом месте, показан текущий вопрос. */
    outcome: z.enum(['NEXT', 'DONE', 'STALE', 'GIFTS_OVER', 'DECLINED', 'CLOSED']),
    total: count,
    /** null — отвечать больше не на что. */
    question: z
      .object({
        position: count,
        kind: SurveyQuestionKind,
        text: z.string(),
        options: z.array(z.object({ id: z.number().int(), text: z.string() }).strict()),
        allowOwn: z.boolean(),
      })
      .strict()
      .nullable(),
    /** Баллы — в минорных единицах. null — опрос без подарка или этому гостю его не будет. */
    gift: z
      .discriminatedUnion('kind', [
        z.object({ kind: z.literal('POINTS'), amount: count }).strict(),
        z.object({ kind: z.literal('CERTIFICATE'), title: z.string() }).strict(),
      ])
      .nullable(),
    /** `PROMISED` — за полный ответ, `LATER` — выдаётся, `GIVEN` — уже на карте. */
    giftState: z.enum(['NONE', 'PROMISED', 'LATER', 'GIVEN']),
    /** Подарки закончились: сколько их было и можно ли ответить без подарка. */
    giftLimit: count.nullable(),
    canGoOn: z.boolean(),
  })
  .strict()
export type GuestSurvey = z.infer<typeof GuestSurvey>

export const GuestSurveys = z.object({ items: z.array(GuestSurvey) }).strict()
export type GuestSurveys = z.infer<typeof GuestSurveys>

/** Присылать ли гостю опросы — на человека, а не на заведение. */
export const GuestSurveySettings = z.object({ surveys: z.boolean() }).strict()
export type GuestSurveySettings = z.infer<typeof GuestSurveySettings>

/** Итоги опроса: по одному вопросу на строку, в том же порядке, что в опросе. */
export const SurveyResults = z
  .object({
    questions: z.array(
      z
        .object({
          /** Сколько гостей ответили на этот вопрос. */
          answers: count,
          /** Средняя оценка; null — вопрос не про оценку или ответов нет. */
          average: z.number().nullable(),
          /** Варианты или оценки. Ноль — никто не выбрал. */
          rows: z.array(z.object({ value: z.number().int(), count }).strict()),
          own: count,
        })
        .strict(),
    ),
  })
  .strict()
export type SurveyResults = z.infer<typeof SurveyResults>

export const SURVEY_ANSWERS_PAGE = 10

/** Кто так ответил. `value` — номер варианта или оценка; `own` — писали своими словами. */
export const SurveyAnswersQuery = z
  .object({
    question: z.coerce
      .number()
      .int()
      .min(0)
      .max(SURVEY_QUESTIONS_MAX - 1)
      .optional(),
    value: z.coerce.number().int().min(1).max(999).optional(),
    own: z.enum(['1']).optional(),
    offset: z.coerce.number().int().min(0).max(100_000).default(0),
  })
  .strict()
  .refine((query) => query.value === undefined || query.question !== undefined, {
    error: 'Назовите вопрос',
  })
export type SurveyAnswersQuery = z.infer<typeof SurveyAnswersQuery>

export const SurveyAnswersPage = z
  .object({
    items: z.array(
      z
        .object({
          id: z.uuid(),
          guestName: z.string().nullable(),
          venue: z.string(),
          question: count,
          rating: z.number().int().nullable(),
          text: z.string().nullable(),
          createdAt: z.iso.datetime(),
        })
        .strict(),
    ),
    total: count,
  })
  .strict()
export type SurveyAnswersPage = z.infer<typeof SurveyAnswersPage>
