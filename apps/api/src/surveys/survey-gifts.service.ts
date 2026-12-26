import { Injectable, Logger } from '@nestjs/common'
import { CertificateOfferReward } from '@positive/contracts'

import { IdempotencyKeyReusedError } from '../core/ledger.errors'
import { LedgerService } from '../core/ledger.service'
import { OfferGrantService } from '../core/offer-grant.service'
import { PrismaService } from '../core/prisma.service'

/**
 * Подарок за опрос — ровно один раз. docs/02, раздел 5.22.
 *
 * СВОЕГО УЧЁТА ДЕНЕГ ЗДЕСЬ НЕТ: баллы даёт журнал, сертификат — общая выдача промокодов.
 *
 * КЛЮЧ ПОВТОРА — НОМЕР ОТВЕТА, А НЕ ГОСТЬ: после слияния карт гость у ответа другой, и по
 * его номеру повтор подарил бы второй раз.
 *
 * ОБЕЩАННОЕ НЕ ТЕРЯЕТСЯ. Сбой оставляет ответ в ISSUING, и фон повторяет с тем же ключом.
 * Шаблон сертификата выключили после запуска — всё равно выдаём: гость уже ответил.
 */

export const surveyGiftKey = (responseId: string): string => `survey:${responseId}`

interface Claim {
  readonly guestId: string
  readonly surveyId: string
  readonly points: number | null
  readonly offerId: string | null
  readonly reward: unknown
  readonly membershipId: string | null
}

@Injectable()
export class SurveyGiftsService {
  private readonly logger = new Logger(SurveyGiftsService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly grants: OfferGrantService,
  ) {}

  /** Выдать обещанное. true — подарок у гостя, сейчас или раньше. */
  async give(tenantId: string, responseId: string, now: Date): Promise<boolean> {
    const claim = await this.claim(tenantId, responseId)
    if (claim === 'GIVEN' || claim === 'NOTHING') {
      return claim === 'GIVEN'
    }

    try {
      const ref = await this.issue(tenantId, responseId, claim, now)
      await this.finish(tenantId, responseId, claim, ref, now)
      return true
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      this.logger.warn(`Подарок за ответ ${responseId} отложен: ${reason}`)
      await this.prisma
        .forTenant(tenantId, (tx) =>
          tx.surveyResponse.updateMany({
            where: { id: responseId, tenantId, giftState: 'ISSUING' },
            data: { giftError: reason.slice(0, 300) },
          }),
        )
        .catch(() => undefined)
      return false
    }
  }

  /** ISSUING ставится до выдачи: с этой секунды слияние карт подарок не отнимает. */
  private async claim(tenantId: string, responseId: string): Promise<Claim | 'GIVEN' | 'NOTHING'> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      await tx.surveyResponse.updateMany({
        where: { id: responseId, tenantId, giftState: 'PENDING' },
        data: { giftState: 'ISSUING' },
      })
      const response = await tx.surveyResponse.findFirst({
        where: { id: responseId, tenantId },
        select: { surveyId: true, guestId: true, giftState: true },
      })
      if (response?.giftState !== 'ISSUING') {
        return response?.giftState === 'ISSUED' ? 'GIVEN' : 'NOTHING'
      }

      const { surveyId, guestId } = response
      const survey = await tx.survey.findUniqueOrThrow({
        where: { id: surveyId },
        select: { giftPoints: true },
      })
      const participant = await tx.surveyTenant.findUniqueOrThrow({
        where: { surveyId_tenantId: { surveyId, tenantId } },
        select: { giftOffer: { select: { id: true, reward: true } } },
      })
      const membership = await tx.membership.findFirst({
        where: { tenantId, guestId },
        select: { id: true },
      })

      return {
        guestId,
        surveyId,
        points: survey.giftPoints,
        offerId: participant.giftOffer?.id ?? null,
        reward: participant.giftOffer?.reward ?? null,
        membershipId: membership?.id ?? null,
      }
    })
  }

  private async issue(
    tenantId: string,
    responseId: string,
    claim: Claim,
    now: Date,
  ): Promise<string | null> {
    const idempotencyKey = surveyGiftKey(responseId)

    if (claim.points === null) {
      if (claim.offerId === null) {
        throw new Error('У опроса нет подарка для этого заведения')
      }
      const grant = await this.grants.issue({
        offerId: claim.offerId,
        guestId: claim.guestId,
        tenantId,
        validityDays: CertificateOfferReward.parse(claim.reward).validityDays,
        idempotencyKey,
        now,
      })
      return grant.id
    }

    if (claim.membershipId === null) {
      throw new Error('У гостя нет карты этого заведения')
    }

    try {
      const { entry } = await this.ledger.grant(
        {
          membershipId: claim.membershipId,
          amount: claim.points,
          idempotencyKey,
          refType: 'promo',
          refId: claim.surveyId,
          source: 'SYSTEM',
          actorType: 'SYSTEM',
        },
        { tenantId },
      )
      return entry.id
    } catch (error) {
      if (!(error instanceof IdempotencyKeyReusedError)) {
        throw error
      }
      // Карты слили между выдачей и этой попыткой: баллы уже пришли на прежнее участие.
      return null
    }
  }

  private async finish(
    tenantId: string,
    responseId: string,
    claim: Claim,
    ref: string | null,
    now: Date,
  ): Promise<void> {
    await this.prisma.forTenant(tenantId, async (tx) => {
      await tx.surveyResponse.updateMany({
        where: { id: responseId, tenantId, giftState: 'ISSUING' },
        data: { giftState: 'ISSUED', giftRef: ref, giftIssuedAt: now, giftError: null },
      })
      // Слияние карт могло пройти, пока выдавали: сертификат идёт за ответом, а не остаётся
      // на карте, которую никто не откроет. Строка ответа уже заперта — гость окончательный.
      const { guestId } = await tx.surveyResponse.findFirstOrThrow({
        where: { id: responseId, tenantId },
        select: { guestId: true },
      })
      if (claim.points === null && ref !== null && guestId !== claim.guestId) {
        await tx.offerGrant.updateMany({
          where: { id: ref, tenantId, guestId: claim.guestId },
          data: { guestId },
        })
      }
    })
  }
}
