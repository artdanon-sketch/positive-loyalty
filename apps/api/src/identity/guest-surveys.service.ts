import { Injectable, NotFoundException } from '@nestjs/common'
import { surveyText } from '@positive/contracts'
import type {
  GuestSurvey,
  GuestSurveys,
  GuestSurveySettings,
  SurveyAnswerInput,
  SurveyLocale,
} from '@positive/contracts'

import { getEnv } from '../common/config/env'
import { PrismaService } from '../core/prisma.service'
import { SurveyAnswersService } from '../surveys/survey-answers.service'
import type { SurveyStep } from '../surveys/survey-step'
import { voiceOf } from '../surveys/survey-voice'
import { currentGuestId } from './current-guest'

/** Больше трёх опросов сразу на карте не показываем. */
const CARD_MAX = 3

/**
 * Опрос в приложении гостя: те же ответы, что из Telegram (`SurveyAnswersService`), другой
 * экран. docs/02, раздел 5.22.
 */
@Injectable()
export class GuestSurveysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly answers: SurveyAnswersService,
  ) {}

  /** Что можно пройти сейчас. Закончившиеся и те, где без подарка не спрашивают, — не здесь. */
  async list(locale: SurveyLocale | null, now = new Date()): Promise<GuestSurveys> {
    const guestId = currentGuestId()
    const items: GuestSurvey[] = []

    for (const id of await this.answers.open(guestId, getEnv().surveysEnabled, now)) {
      const step = await this.answers.current(guestId, id, now)
      if (step.outcome === 'NEXT' || (step.outcome === 'GIFTS_OVER' && step.canGoOn)) {
        items.push(await this.view(id, step, locale))
      }
      if (items.length === CARD_MAX) {
        break
      }
    }
    return { items }
  }

  /** Один опрос — по ссылке из уведомления: он мог закончиться или быть уже пройден. */
  async one(id: string, locale: SurveyLocale | null): Promise<GuestSurvey> {
    return this.show(id, await this.answers.current(currentGuestId(), id), locale)
  }

  async answer(
    id: string,
    input: SurveyAnswerInput,
    locale: SurveyLocale | null,
  ): Promise<GuestSurvey> {
    return this.show(id, await this.answers.answer(currentGuestId(), id, input), locale)
  }

  async decline(id: string, locale: SurveyLocale | null): Promise<GuestSurvey> {
    return this.show(id, await this.answers.decline(currentGuestId(), id), locale)
  }

  async settings(): Promise<GuestSurveySettings> {
    return { surveys: !(await this.answers.optedOut(currentGuestId())) }
  }

  async save({ surveys }: GuestSurveySettings): Promise<GuestSurveySettings> {
    await this.answers.setOptOut(currentGuestId(), !surveys)
    return { surveys }
  }

  /** Гость увидит этот ответ сейчас же: «подарок у вас» фону повторять незачем. */
  private async show(
    id: string,
    step: SurveyStep,
    locale: SurveyLocale | null,
  ): Promise<GuestSurvey> {
    const view = await this.view(id, step, locale)
    await this.answers.told(step)
    return view
  }

  private async view(
    id: string,
    step: SurveyStep,
    screen: SurveyLocale | null,
  ): Promise<GuestSurvey> {
    const { outcome, tenantId, guestId, question, sourceLocale } = step
    // Чужой опрос и несуществующий неотличимы.
    if (outcome === 'NOT_FOUND' || tenantId === null || guestId === null) {
      throw new NotFoundException({ error: { code: 'NOT_FOUND', message: 'Опрос не найден' } })
    }
    const voice = await this.prisma.$transaction((tx) => voiceOf(tx, id, tenantId, guestId, screen))
    const { locale } = voice
    const giftState = giftStateOf(step)

    return {
      id,
      tenantId,
      venue: voice.venue,
      locale,
      outcome,
      total: step.total,
      question:
        question === null
          ? null
          : {
              position: question.position,
              kind: question.kind,
              allowOwn: question.allowOwn,
              text: surveyText(question.texts, locale, sourceLocale),
              options: question.options.map((option) => ({
                id: option.id,
                text: surveyText(option.texts, locale, sourceLocale),
              })),
            },
      gift: giftState === 'NONE' ? null : voice.gift,
      giftState,
      giftLimit: voice.limit,
      canGoOn: step.canGoOn,
    }
  }
}

const giftStateOf = ({ outcome, gift }: SurveyStep): GuestSurvey['giftState'] => {
  if (gift === null) {
    return 'NONE'
  }
  if (outcome === 'DONE') {
    return gift.state === 'ISSUED'
      ? 'GIVEN'
      : gift.state === 'PENDING' || gift.state === 'ISSUING'
        ? 'LATER'
        : 'NONE'
  }
  return gift.promised ? 'PROMISED' : 'NONE'
}
