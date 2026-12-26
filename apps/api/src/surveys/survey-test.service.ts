import { Injectable } from '@nestjs/common'
import type { SurveyAnswerInput, SurveyLocale } from '@positive/contracts'

import { PrismaService } from '../core/prisma.service'
import { SurveyChatsService, type ChatKey } from './survey-chats.service'
import {
  answerTo,
  localesOf,
  NOBODY,
  readQuestion,
  surveyInclude,
  type LoadedSurvey,
  type SurveyStep,
} from './survey-step'

/**
 * Проба опроса: сотрудник проходит его в своём Telegram как гость. docs/02, раздел 5.22.
 *
 * НИ ОТВЕТА, НИ ПОДАРКА. Место в пробе хранит её экран (`SurveyChat`, слот TEST), поэтому в
 * итоги, пределы и выдачу ей попасть нечем.
 */
@Injectable()
export class SurveyTestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chats: SurveyChatsService,
  ) {}

  async begin(key: ChatKey): Promise<SurveyStep> {
    // Черновик могли переписать без этого заведения — ссылка на него уже ни к чему.
    const invited = await this.prisma.forTenant(key.tenantId, (tx) =>
      tx.surveyTenant.count({ where: { surveyId: key.surveyId, tenantId: key.tenantId } }),
    )
    if (invited === 0) {
      return NOBODY
    }
    await this.chats.restart(key)
    return this.current(key)
  }

  async current(key: ChatKey): Promise<SurveyStep> {
    const chat = await this.chats.find(key.guestId, key.surveyId, 'TEST')
    return chat === null ? NOBODY : stepAt(await this.survey(key), key, chat.position)
  }

  async answer(key: ChatKey, input: SurveyAnswerInput): Promise<SurveyStep> {
    const survey = await this.survey(key)
    const question = survey.questions[input.position]
    if (question !== undefined) {
      answerTo(question, input)
      await this.chats.advance(key, input.position)
    }
    return this.current(key)
  }

  async decline(key: ChatKey): Promise<SurveyStep> {
    return { ...(await this.current(key)), outcome: 'DECLINED', question: null }
  }

  private async survey({ surveyId, tenantId }: ChatKey): Promise<LoadedSurvey> {
    return this.prisma.forTenant(tenantId, (tx) =>
      tx.survey.findUniqueOrThrow({ where: { id: surveyId }, include: surveyInclude }),
    )
  }
}

/** Подарок в пробе показываем как настоящий: сотрудник проверяет ровно то, что увидит гость. */
const stepAt = (
  survey: LoadedSurvey,
  { guestId, tenantId }: ChatKey,
  position: number,
): SurveyStep => {
  const question = survey.questions[position]
  const done = question === undefined
  return {
    outcome: done ? 'DONE' : 'NEXT',
    guestId,
    responseId: null,
    tenantId,
    sourceLocale: survey.sourceLocale as SurveyLocale,
    locales: localesOf(survey),
    question: done ? null : readQuestion(question),
    total: survey.questions.length,
    gift:
      survey.giftLimit === null
        ? null
        : { state: done ? 'ISSUED' : 'NONE', points: survey.giftPoints, promised: true },
    canGoOn: false,
  }
}
