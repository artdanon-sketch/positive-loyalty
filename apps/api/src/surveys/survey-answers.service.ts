import { BadRequestException, Injectable } from '@nestjs/common'
import { SURVEY_HOLD_MS, SurveyOption, SurveyTexts } from '@positive/contracts'
import type { SurveyAnswerInput, SurveyLocale } from '@positive/contracts'
import { z } from 'zod'

import { PrismaService } from '../core/prisma.service'
import type {
  Prisma,
  SurveyGiftState,
  SurveyQuestion,
  SurveyResponse,
} from '../generated/prisma/client'
import { SurveyGiftsService } from './survey-gifts.service'
import {
  asGuest,
  asTenant,
  closingAt,
  graceUntil,
  returnPlace,
  takePlace,
  type Tx,
} from './survey-places'

/**
 * Ответы гостя на опрос — одни на все каналы. docs/02, раздел 5.22.
 *
 * ХОЗЯИНА ОТВЕТА НАЗЫВАЕТ КАНАЛ (вошедший в приложение, Telegram-аккаунт нажавшего), а не
 * кнопка: пересланное сообщение чужой ответ не изменит.
 *
 * ОДИН ГОСТЬ — ОДНА ОЧЕРЕДЬ. Каждый ответ сначала пишет строку получателя. Двадцать нажатий
 * сразу, Telegram вместе с приложением, слияние карт в ту же секунду — все ждут на ней, и
 * каждый следующий видит уже сделанное предыдущим.
 *
 * МЕСТО НА ПОДАРОК ЗАНИМАЕТСЯ ПЕРВЫМ ОТВЕТОМ, а не последним: обещанное не пропадёт, пока
 * человек отвечает. Последний ответ и «подарок ждёт выдачи» — одна транзакция.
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
  readonly responseId: string | null
  /** От имени какого заведения опрос пришёл — оно и дарит. */
  readonly tenantId: string | null
  readonly sourceLocale: SurveyLocale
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
  } | null
  /** Подарки кончились, но ответить всё равно можно. */
  readonly canGoOn: boolean
}

const surveyInclude = {
  questions: { orderBy: { position: 'asc' } },
} satisfies Prisma.SurveyInclude

type LoadedSurvey = Prisma.SurveyGetPayload<{ include: typeof surveyInclude }>

interface Desk {
  readonly guestId: string
  /** Заведение, от имени которого идёт ответ. */
  readonly tenantId: string
  readonly survey: LoadedSurvey
  readonly response: SurveyResponse | null
}

const NOBODY: SurveyStep = {
  outcome: 'NOT_FOUND',
  responseId: null,
  tenantId: null,
  sourceLocale: 'ru',
  question: null,
  total: 0,
  gift: null,
  canGoOn: false,
}

/** Больше стольких слияний подряд у одного гостя не бывает. */
const MERGE_HOPS = 5

@Injectable()
export class SurveyAnswersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gifts: SurveyGiftsService,
  ) {}

  /** Что показать гостю сейчас. Ничего не меняет. */
  async current(guestId: string, surveyId: string, now = new Date()): Promise<SurveyStep> {
    return this.prisma.$transaction(async (tx) => {
      const desk = await this.sit(tx, guestId, surveyId, null)
      return desk === null ? NOBODY : step(desk, standing(desk, now) ?? 'NEXT')
    })
  }

  async answer(
    guestId: string,
    surveyId: string,
    input: SurveyAnswerInput,
    now = new Date(),
  ): Promise<SurveyStep> {
    const result = await this.prisma.$transaction(async (tx) => {
      const desk = await this.sit(tx, guestId, surveyId, now)
      return desk === null ? NOBODY : this.write(tx, desk, input, now)
    })

    return this.settle(result, now)
  }

  /** «Не хочу отвечать»: место возвращается сразу, повтор ничего не меняет. */
  async decline(guestId: string, surveyId: string, now = new Date()): Promise<SurveyStep> {
    return this.prisma.$transaction(async (tx) => {
      const desk = await this.sit(tx, guestId, surveyId, now)
      if (desk === null) {
        return NOBODY
      }
      const { survey, tenantId, response } = desk
      if (response !== null && (response.finishedAt !== null || response.declinedAt !== null)) {
        return step(desk, response.finishedAt === null ? 'DECLINED' : 'DONE')
      }

      const held = response?.giftState === 'RESERVED'
      const next = await this.save(tx, desk, {
        declinedAt: now,
        ...(held ? { giftState: 'RELEASED' as const } : {}),
      })
      if (held) {
        await returnPlace(tx, survey)
        await asTenant(tx, tenantId)
      }
      return step({ ...desk, response: next }, 'DECLINED')
    })
  }

  /** «Больше не присылать опросы» — на человека, а не на заведение. Начатое не закрывает. */
  async setOptOut(guestId: string, optOut: boolean): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const own = await currentCard(tx, guestId)
      await asGuest(tx, own)
      await tx.guest.update({ where: { id: own }, data: { surveysOptOut: optOut } })
    })
  }

  /**
   * Сесть за опрос: карта, очередь, ответ.
   *
   * `lockAt` — момент ответа: строка получателя пишется, и до конца транзакции никто другой
   * с этим гостем не работает. null — только посмотреть.
   */
  private async sit(
    tx: Tx,
    guestId: string,
    surveyId: string,
    lockAt: Date | null,
  ): Promise<Desk | null> {
    for (let hop = 0; hop < MERGE_HOPS; hop += 1) {
      const card = await currentCard(tx, guestId)
      await asGuest(tx, card)
      const seat = await tx.surveyRecipient.findUnique({
        where: { surveyId_guestId: { surveyId, guestId: card } },
        select: { id: true, tenantId: true },
      })
      if (seat === null) {
        return null
      }

      if (lockAt !== null) {
        await asTenant(tx, seat.tenantId)
        const locked = await tx.surveyRecipient.updateMany({
          where: { id: seat.id, tenantId: seat.tenantId, guestId: card },
          data: { touchedAt: lockAt },
        })
        // Пока ждали очереди, карты слили: и строка, и ответ теперь у другой.
        if (locked.count === 0 || (await currentCard(tx, card)) !== card) {
          continue
        }
        await asGuest(tx, card)
      }

      // Ответ мог прийти от имени другого заведения сети — после слияния карт.
      const live = await tx.surveyResponse.findFirst({
        where: { surveyId, guestId: card, slot: 'LIVE' },
        select: { id: true, tenantId: true },
      })
      const tenantId = live?.tenantId ?? seat.tenantId
      await asTenant(tx, tenantId)

      if (live !== null && lockAt !== null) {
        // Место просроченного ответа может возвращать фон — он очереди получателя не держит.
        await tx.$executeRaw`SELECT 1 FROM "SurveyResponse" WHERE "id" = ${live.id} FOR UPDATE`
      }

      return {
        guestId: card,
        tenantId,
        survey: await tx.survey.findUniqueOrThrow({
          where: { id: surveyId },
          include: surveyInclude,
        }),
        response:
          live === null
            ? null
            : await tx.surveyResponse.findUniqueOrThrow({ where: { id: live.id } }),
      }
    }

    throw new Error(`Карта гостя ${guestId} слита слишком много раз подряд`)
  }

  private async write(
    tx: Tx,
    desk: Desk,
    input: SurveyAnswerInput,
    now: Date,
  ): Promise<SurveyStep> {
    const over = standing(desk, now)
    if (over !== null) {
      return step(desk, over)
    }

    const { survey, tenantId, guestId, response } = desk
    const position = response?.position ?? 0
    const question = survey.questions[position]
    if (question === undefined || input.position !== position) {
      return step(desk, 'STALE')
    }
    const answer = answerTo(question, input)

    let gift: SurveyGiftState = response?.giftState ?? 'NONE'
    if (survey.giftLimit !== null && (response === null || gift === 'RELEASED')) {
      if (await takePlace(tx, survey)) {
        gift = 'RESERVED'
      } else if (input.withoutGift === true && canGoOn(desk)) {
        gift = 'NONE'
      } else {
        return step(desk, 'GIFTS_OVER')
      }
      await asTenant(tx, tenantId)
    }

    const last = position + 1 >= survey.questions.length
    const saved = await this.save(tx, desk, {
      startedAt: response?.startedAt ?? now,
      position: position + 1,
      ...(last ? { finishedAt: now } : {}),
      giftState: last && gift === 'RESERVED' ? 'PENDING' : gift,
      // Срок места — от первого ответа, а не от каждого.
      ...(gift === 'RESERVED' && response?.giftState !== 'RESERVED'
        ? { giftHeldUntil: new Date(now.getTime() + SURVEY_HOLD_MS) }
        : {}),
    })
    await tx.surveyAnswer.create({
      data: {
        responseId: saved.id,
        questionId: question.id,
        surveyId: survey.id,
        tenantId,
        guestId,
        ...answer,
      },
    })

    return step({ ...desk, response: saved }, last ? 'DONE' : 'NEXT')
  }

  private async save(
    tx: Tx,
    { response, survey, tenantId, guestId }: Desk,
    data: ResponsePatch,
  ): Promise<SurveyResponse> {
    return response === null
      ? tx.surveyResponse.create({ data: { surveyId: survey.id, tenantId, guestId, ...data } })
      : tx.surveyResponse.update({ where: { id: response.id }, data })
  }

  /** «Спасибо, баллы у вас» — только после выдачи. Не вышло сейчас — фон повторит. */
  private async settle(result: SurveyStep, now: Date): Promise<SurveyStep> {
    const { gift, responseId, tenantId } = result
    if (
      responseId === null ||
      tenantId === null ||
      gift === null ||
      (gift.state !== 'PENDING' && gift.state !== 'ISSUING')
    ) {
      return result
    }
    return (await this.gifts.give(tenantId, responseId, now))
      ? { ...result, gift: { ...gift, state: 'ISSUED' } }
      : result
  }
}

interface ResponsePatch {
  startedAt?: Date
  position?: number
  finishedAt?: Date
  declinedAt?: Date
  giftState?: SurveyGiftState
  giftHeldUntil?: Date
}

/** Карта, на которой гость сейчас: слитая ведёт на оставшуюся. */
const currentCard = async (tx: Tx, guestId: string): Promise<string> => {
  let id = guestId
  for (let hop = 0; hop < MERGE_HOPS; hop += 1) {
    await asGuest(tx, id)
    const merge = await tx.guestCardMerge.findFirst({
      where: { absorbedGuestId: id },
      select: { survivorGuestId: true },
    })
    if (merge === null) {
      return id
    }
    id = merge.survivorGuestId
  }
  return id
}

/** Почему отвечать уже нельзя. null — можно. */
const standing = ({ survey, response }: Desk, now: Date): SurveyOutcome | null => {
  if (response !== null && response.finishedAt !== null) return 'DONE'
  if (response !== null && response.declinedAt !== null) return 'DECLINED'
  if (survey.status === 'DRAFT' || survey.status === 'SCHEDULED') return 'CLOSED'
  // Начавшему обещано: сутки после конца или остановки он ещё дописывает.
  const until = response?.startedAt ? graceUntil(survey) : closingAt(survey)
  return now.getTime() < until ? null : 'CLOSED'
}

/** Без подарка отвечают, если так решил владелец — или гость уже начал. */
const canGoOn = ({ survey, response }: Desk): boolean =>
  survey.giftsOver === 'KEEP_ASKING' || response !== null

const Options = z.array(SurveyOption)

const step = (desk: Desk, outcome: SurveyOutcome): SurveyStep => {
  const { survey, response, tenantId } = desk
  const position = response?.position ?? 0
  const asking = outcome === 'NEXT' || outcome === 'STALE' || outcome === 'GIFTS_OVER'
  const question = asking ? survey.questions[position] : undefined

  return {
    outcome,
    responseId: response?.id ?? null,
    tenantId,
    sourceLocale: survey.sourceLocale as SurveyLocale,
    question:
      question === undefined
        ? null
        : {
            position,
            kind: question.kind,
            allowOwn: question.allowOwn,
            texts: SurveyTexts.parse(question.texts),
            options: Options.parse(question.options),
          },
    total: survey.questions.length,
    gift:
      survey.giftLimit === null
        ? null
        : { state: response?.giftState ?? 'NONE', points: survey.giftPoints },
    canGoOn: outcome === 'GIFTS_OVER' && canGoOn(desk),
  }
}

/** Ответ подходит к вопросу — или отказ: кнопок с такими номерами мы не показывали. */
const answerTo = (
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
