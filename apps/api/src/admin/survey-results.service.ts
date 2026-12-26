import { Injectable } from '@nestjs/common'
import { SURVEY_ANSWERS_PAGE } from '@positive/contracts'
import type { SurveyAnswersPage, SurveyAnswersQuery, SurveyResults } from '@positive/contracts'

import { PrismaService } from '../core/prisma.service'
import type { Prisma } from '../generated/prisma/client'
import { SurveysService } from './surveys.service'

/**
 * Итоги опроса. docs/02, раздел 5.22.
 *
 * КАЖДОЕ ЗАВЕДЕНИЕ СЧИТАЕТСЯ ПОД СВОИМ КОНТУРОМ и складывается уже здесь: менеджер одного
 * не видит ответов гостей соседнего, даже если опрос общий. Список заведений даёт
 * `SurveysService.one` — чужой опрос там же и отвечает 404.
 *
 * Считаем и недописавших: на первый вопрос они ответили. Дубли после слияния карт — нет
 * (`slot = 'LIVE'`): человек один.
 */

interface Tally {
  readonly position: number
  readonly rating: number | null
  readonly optionIds: number[]
  readonly own: boolean
  readonly count: number
}

const RATINGS = [5, 4, 3, 2, 1] as const

@Injectable()
export class SurveyResultsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly surveys: SurveysService,
  ) {}

  async results(id: string): Promise<SurveyResults> {
    const survey = await this.surveys.one(id)
    const tallies = (
      await Promise.all(
        survey.venues.map(({ tenantId }) =>
          this.prisma.forTenant(
            tenantId,
            (tx) => tx.$queryRaw<Tally[]>`
              SELECT q."position", a."rating", a."optionIds", a."text" IS NOT NULL AS own,
                     count(*)::int AS count
              FROM "SurveyAnswer" a
              JOIN "SurveyResponse" r ON r."id" = a."responseId" AND r."slot" = 'LIVE'
              JOIN "SurveyQuestion" q ON q."id" = a."questionId"
              WHERE a."surveyId" = ${id} AND a."tenantId" = ${tenantId}
              GROUP BY 1, 2, 3, 4`,
          ),
        ),
      )
    ).flat()

    return {
      questions: survey.questions.map(({ kind, options }, position) => {
        const mine = tallies.filter((row) => row.position === position)
        const total = (rows: readonly Tally[]): number =>
          rows.reduce((sum, row) => sum + row.count, 0)
        const answers = total(mine)

        return {
          answers,
          average:
            kind === 'RATING' && answers > 0
              ? mine.reduce((sum, row) => sum + (row.rating ?? 0) * row.count, 0) / answers
              : null,
          rows: (kind === 'RATING' ? RATINGS : options.map((option) => option.id)).map((value) => ({
            value,
            count: total(
              mine.filter((row) =>
                kind === 'RATING' ? row.rating === value : row.optionIds.includes(value),
              ),
            ),
          })),
          own: total(mine.filter((row) => row.own)),
        }
      }),
    }
  }

  async who(
    id: string,
    { question, value, own, offset }: SurveyAnswersQuery,
  ): Promise<SurveyAnswersPage> {
    const survey = await this.surveys.one(id)
    const kind = question === undefined ? undefined : survey.questions[question]?.kind

    const parts = await Promise.all(
      survey.venues.map(({ tenantId, brandName }) =>
        this.prisma.forTenant(tenantId, async (tx) => {
          const where: Prisma.SurveyAnswerWhereInput = {
            surveyId: id,
            tenantId,
            response: { slot: 'LIVE' },
            ...(question === undefined ? {} : { question: { position: question } }),
            ...(value === undefined
              ? {}
              : kind === 'RATING'
                ? { rating: value }
                : { optionIds: { has: value } }),
            ...(own === undefined ? {} : { text: { not: null } }),
          }
          const rows = await tx.surveyAnswer.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            // Страница общая на все заведения: какое даст её строки, заранее не известно.
            take: offset + SURVEY_ANSWERS_PAGE,
            select: {
              id: true,
              rating: true,
              text: true,
              createdAt: true,
              question: { select: { position: true } },
              guest: { select: { displayName: true } },
            },
          })
          return {
            total: await tx.surveyAnswer.count({ where }),
            items: rows.map((row) => ({
              id: row.id,
              guestName: row.guest.displayName,
              venue: brandName,
              question: row.question.position,
              rating: row.rating,
              text: row.text,
              createdAt: row.createdAt.toISOString(),
            })),
          }
        }),
      ),
    )

    return {
      total: parts.reduce((sum, part) => sum + part.total, 0),
      items: parts
        .flatMap((part) => part.items)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
        .slice(offset, offset + SURVEY_ANSWERS_PAGE),
    }
  }
}
