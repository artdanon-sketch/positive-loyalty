import { addDays, localTime, zonedMoment } from '@positive/contracts'

import type { LedgerEntry, Prisma } from '../generated/prisma/client'

import { REFERRAL_REWARD_KEY_PREFIX } from './referral-shares'

/**
 * Какая запись журнала превращается в сообщение гостю и когда. docs/02, раздел 5.6.15.
 *
 * Строка очереди пишется В ТОЙ ЖЕ ТРАНЗАКЦИИ, что и операция (LedgerService.commit), а
 * отправляет её фон (identity/points-notice.service.ts): касса и кнопка владельца сети не ждут.
 */

/** Возврат подарков первой покупки — `MembershipRulesService.takeBackFirstPurchaseGifts`. */
export const VOID_GIFT_KEY_PREFIX = 'void-gift:'

/** Проценты с покупок друзей — одной сводкой в это время по часам заведения. */
const DIGEST_MINUTES = 11 * 60

/** Записи одного чека рождаются друг за другом: ждём, чтобы сложить их в одно сообщение. */
const GATHER_MS = 20_000

type NoticeRow = Pick<LedgerEntry, 'type' | 'amount' | 'refType' | 'source' | 'idempotencyKey'>

/** Процент с покупки друга, его уменьшение или отмена — не разовая награда за друга. */
export const isReferralShare = (row: Pick<NoticeRow, 'refType' | 'idempotencyKey'>): boolean =>
  row.refType === 'referral' &&
  !row.idempotencyKey.startsWith(REFERRAL_REWARD_KEY_PREFIX) &&
  !row.idempotencyKey.startsWith(VOID_GIFT_KEY_PREFIX)

/**
 * О чём молчим: пустые записи; сгорание; баллы рассылки и общего промокода (`promo`) — о них
 * гость узнаёт из самой рассылки или вводит код сам.
 */
export const isSilentEntry = (row: Pick<NoticeRow, 'type' | 'amount' | 'refType'>): boolean =>
  row.amount === 0 || row.type === 'EXPIRE' || row.refType === 'promo'

/** Ближайшие одиннадцать утра заведения. */
export const digestMoment = (now: Date, timezone: string): Date => {
  const { day } = localTime(now, timezone)
  const today = zonedMoment(day, DIGEST_MINUTES, timezone)

  return today > now ? today : zonedMoment(addDays(day, 1), DIGEST_MINUTES, timezone)
}

export const enqueuePointsNotice = async (
  tx: Prisma.TransactionClient,
  row: LedgerEntry,
  now: Date = new Date(),
): Promise<void> => {
  if (isSilentEntry(row)) {
    return
  }

  let nextAt = new Date(now.getTime() + GATHER_MS)

  if (isReferralShare(row)) {
    const tenant = await tx.tenant.findUnique({
      where: { id: row.tenantId },
      select: { timezone: true },
    })
    nextAt = digestMoment(now, tenant?.timezone ?? 'Asia/Bangkok')
  } else if (row.source === 'STAFF_MANUAL' && row.refType === null) {
    nextAt = now
  }

  // ТОЛЬКО ВСТАВКА. Чтение очереди внутри Serializable сталкивало бы кассы между собой.
  await tx.guestPointsNotice.createMany({
    data: [{ tenantId: row.tenantId, guestId: row.guestId, entryId: row.id, nextAt }],
  })
}
