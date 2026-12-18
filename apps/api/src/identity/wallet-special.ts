import { specialLang, specialTerms } from '@positive/contracts'
import type { WalletSpecial } from '@positive/contracts'

import { specialOf } from '../core/offer-grant.service'

/** Гостевой контур пояса заведения не отдаёт; все заведения сети — на Пхукете. */
const VENUE_TIMEZONE = 'Asia/Bangkok'

/**
 * Спецпредложение в кошельке гостя: сколько ждать, сколько осталось и условия словами.
 * null — обычный подарок.
 */
export const walletSpecial = (
  grant: {
    readonly issuedAt: Date
    readonly startsAt: Date | null
    readonly expiresAt: Date
    readonly offer: { readonly reward: unknown }
  },
  now: Date,
  locale: string,
): WalletSpecial | null => {
  const reward = specialOf(grant.offer.reward)

  if (reward === null) {
    return null
  }

  const startsAt = grant.startsAt ?? grant.issuedAt
  const secondsTo = (at: Date): number =>
    Math.max(0, Math.floor((at.getTime() - now.getTime()) / 1000))

  return {
    startsInSec: secondsTo(startsAt),
    endsInSec: secondsTo(grant.expiresAt),
    terms: specialTerms({
      reward,
      period: { startsAt, expiresAt: grant.expiresAt },
      venue: '',
      timezone: VENUE_TIMEZONE,
      now,
      lang: specialLang(locale),
    }),
  }
}
