import { Injectable, Logger } from '@nestjs/common'

import { forEachBackgroundTenant } from '../core/background-tenants'
import { PrismaService } from '../core/prisma.service'
import { SurveyGiftsService } from './survey-gifts.service'
import { asTenant, graceUntil, returnPlace } from './survey-places'

/** Сколько ответов одного заведения за проход: каждый подарок — своя транзакция. */
const BATCH = 50

/**
 * Опросы без гостя за спиной: начать и закончить в срок, вернуть просроченные места,
 * довыдать обещанное. docs/02, раздел 5.22. Сообщения шлёт `identity/survey-send.service.ts`.
 */
@Injectable()
export class SurveyBackgroundService {
  private readonly logger = new Logger(SurveyBackgroundService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly gifts: SurveyGiftsService,
  ) {}

  async tick(now = new Date()): Promise<void> {
    await forEachBackgroundTenant(this.prisma, this.logger, 'SURVEYS', now, async (tenantId) => {
      await this.turn(tenantId, now)
      await this.releaseExpired(tenantId, now)
      await this.giveOwed(tenantId, now)
    })
  }

  /**
   * Начать назначенные, закончить вышедшие по сроку и те, где подарки разобрали, а владелец
   * велел на этом кончить. Начавших конец не трогает: у них ещё сутки.
   */
  private async turn(tenantId: string, now: Date): Promise<void> {
    await this.prisma.forTenant(tenantId, async (tx) => {
      const surveys = await tx.survey.findMany({
        where: {
          status: { in: ['SCHEDULED', 'RUNNING'] },
          tenants: { some: { tenantId } },
        },
      })

      for (const survey of surveys) {
        await asTenant(tx, survey.tenantId)
        const begun = survey.startsAt === null || survey.startsAt <= now

        if (survey.status === 'SCHEDULED' && begun) {
          await tx.survey.updateMany({
            where: { id: survey.id, status: 'SCHEDULED' },
            data: { status: 'RUNNING' },
          })
        }

        const expired = survey.endsAt !== null && survey.endsAt <= now
        const givenOut =
          survey.giftsOver === 'FINISH' &&
          survey.giftLimit !== null &&
          survey.giftsTaken >= survey.giftLimit
        if (begun && (expired || givenOut)) {
          await tx.survey.updateMany({
            // Срок мог продлить владелец, пока мы читали: условие — ещё раз, в самой записи.
            where: {
              id: survey.id,
              status: 'RUNNING',
              ...(givenOut ? {} : { endsAt: { lte: now } }),
            },
            data: { status: 'FINISHED', closedAt: now },
          })
        }
      }
    })
  }

  /** Обещали и не дождались: сутки вышли — место достаётся другому. */
  private async releaseExpired(tenantId: string, now: Date): Promise<void> {
    const rows = await this.prisma.forTenant(tenantId, async (tx) => {
      const held = await tx.surveyResponse.findMany({
        where: { tenantId, giftState: 'RESERVED', giftHeldUntil: { lte: now } },
        orderBy: { giftHeldUntil: 'asc' },
        select: { id: true, surveyId: true },
      })
      const surveys = await tx.survey.findMany({
        where: { id: { in: [...new Set(held.map((row) => row.surveyId))] } },
        select: { id: true, tenantId: true, endsAt: true, closedAt: true },
      })
      return held.flatMap((row) => {
        const survey = surveys.find((item) => item.id === row.surveyId)
        return survey === undefined ? [] : [{ id: row.id, survey }]
      })
    })

    for (const { id, survey } of rows) {
      // Опрос закрыли, а гость ещё вправе дописать: обещанное держим до конца этих суток.
      const until = graceUntil(survey)
      if (survey.closedAt !== null && now.getTime() < until) {
        continue
      }
      await this.prisma.forTenant(tenantId, async (tx) => {
        const released = await tx.surveyResponse.updateMany({
          where: { id, tenantId, giftState: 'RESERVED', giftHeldUntil: { lte: now } },
          data: { giftState: 'RELEASED' },
        })
        if (released.count === 1) {
          await returnPlace(tx, survey)
        }
      })
    }
  }

  /** Выдача сорвалась или процесс упал сразу после последнего ответа. */
  private async giveOwed(tenantId: string, now: Date): Promise<void> {
    const owed = await this.prisma.forTenant(tenantId, (tx) =>
      tx.surveyResponse.findMany({
        where: { tenantId, giftState: { in: ['PENDING', 'ISSUING'] } },
        // Без ошибок — вперёд: пятьдесят безнадёжных не должны заслонить остальных.
        orderBy: [{ giftError: { sort: 'asc', nulls: 'first' } }, { finishedAt: 'asc' }],
        take: BATCH,
        select: { id: true },
      }),
    )
    for (const { id } of owed) {
      await this.gifts.give(tenantId, id, now)
    }
  }
}
