/**
 * Чистые расчёты «Заработано на друзьях». docs/02, раздел 5.6.9.
 * Сервис (referral-earnings.service.ts) достаёт строки, здесь — только арифметика.
 */

import { REFERRAL_REWARD_KEY_PREFIX } from './referral-shares'

/** Начисление за друзей — строка баллов или денег, ещё не отменённая. */
export interface EarnRow {
  readonly idempotencyKey: string
  readonly amount: number
  readonly createdAt: Date
}

/** Окно «за последние дни» в сводке гостя. */
export const RECENT_DAYS = 30

/**
 * Имя друга — сокращённо: «Анна Котова» → «Анна К.». Чужой гость видит, кто
 * пришёл по его ссылке, но не фамилию целиком.
 */
export const shortName = (displayName: string | null): string | null => {
  const parts = (displayName ?? '')
    .trim()
    .split(/\s+/u)
    .filter((part) => part.length > 0)
  const [first, second] = parts

  if (first === undefined) {
    return null
  }

  return second === undefined ? first : `${first} ${[...second][0] ?? ''}.`
}

/**
 * Принёс ли эту строку конкретный друг. Разовая награда — `referral:{друг}`,
 * процент с его чека — `referral-share:{друг}:{чек}:{круг}`. Проценты кругов
 * глубже первого носят id друга друга и сюда не попадают — они в общей сумме.
 */
export const isFromFriend = (key: string, friendMembershipId: string): boolean =>
  key === `${REFERRAL_REWARD_KEY_PREFIX}${friendMembershipId}` ||
  key.startsWith(`referral-share:${friendMembershipId}:`)

/**
 * С какого круга строка: разовая награда — всегда за своего друга (1), у процента номер
 * круга — последним в ключе. Чек внутри ключа может содержать двоеточия, поэтому — с конца.
 */
export const circleOf = (key: string): number =>
  key.startsWith(REFERRAL_REWARD_KEY_PREFIX) ? 1 : Number(key.slice(key.lastIndexOf(':') + 1))

export const sumOf = (rows: readonly EarnRow[]): number =>
  rows.reduce((total, row) => total + row.amount, 0)

export const sumSince = (rows: readonly EarnRow[], since: Date): number =>
  sumOf(rows.filter((row) => row.createdAt >= since))

export const earnedFrom = (rows: readonly EarnRow[], friendMembershipId: string): number =>
  sumOf(rows.filter((row) => isFromFriend(row.idempotencyKey, friendMembershipId)))
