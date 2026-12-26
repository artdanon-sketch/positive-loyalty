import { SURVEY_HOLD_MS } from '@positive/contracts'

import type { Prisma } from '../generated/prisma/client'

/**
 * Места на подарки и контуры базы — общее для ответов, выдачи и слияния карт.
 * docs/02, раздел 5.22.
 *
 * ПОРЯДОК БЛОКИРОВОК ОДИН НА ВСЕХ: получатель → ответ → опрос. Кто возьмёт иначе,
 * однажды запрёт другого.
 */

export type Tx = Prisma.TransactionClient

export const asGuest = async (tx: Tx, guestId: string): Promise<void> => {
  await tx.$executeRaw`SELECT set_config('app.guest_id', ${guestId}, true)`
}

export const asTenant = async (tx: Tx, tenantId: string): Promise<void> => {
  await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`
}

/** Больше стольких слияний подряд у одного гостя не бывает. */
export const MERGE_HOPS = 5

/** Карта, на которой гость сейчас: слитая ведёт на оставшуюся. Контур остаётся за гостем. */
export const currentCard = async (tx: Tx, guestId: string): Promise<string> => {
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

/** Опрос меняется только под контуром ведущего заведения (`Survey.tenantId`). */
interface LedSurvey {
  readonly id: string
  readonly tenantId: string
}

/**
 * Занять место. Предел — в самом UPDATE: двое за последним местом встают в очередь на
 * строке опроса, и второй видит уже занятое. Контур остаётся за ведущим заведением.
 */
export const takePlace = async (tx: Tx, survey: LedSurvey): Promise<boolean> => {
  await asTenant(tx, survey.tenantId)
  return (
    (await tx.$executeRaw`
      UPDATE "Survey" SET "giftsTaken" = "giftsTaken" + 1
      WHERE "id" = ${survey.id} AND "giftsTaken" < "giftLimit"
    `) === 1
  )
}

/** Вернуть место. Контур остаётся за ведущим заведением. */
export const returnPlace = async (tx: Tx, survey: LedSurvey): Promise<void> => {
  await asTenant(tx, survey.tenantId)
  await tx.$executeRaw`
    UPDATE "Survey" SET "giftsTaken" = "giftsTaken" - 1 WHERE "id" = ${survey.id}
  `
}

/** Когда опрос перестаёт принимать новых: конец срока или остановка — что раньше. */
export const closingAt = (survey: { endsAt: Date | null; closedAt: Date | null }): number =>
  Math.min(survey.endsAt?.getTime() ?? Infinity, survey.closedAt?.getTime() ?? Infinity)

/** До какого момента начавший может дописать. */
export const graceUntil = (survey: { endsAt: Date | null; closedAt: Date | null }): number =>
  closingAt(survey) + SURVEY_HOLD_MS
