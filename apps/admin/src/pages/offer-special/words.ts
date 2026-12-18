import { specialPeriod, specialReward } from '@positive/contracts'
import type {
  CreateOfferInput,
  OfferVenues,
  SpecialContext,
  SpecialLang,
} from '@positive/contracts'

import { SAME_VENUE } from './draft'
import type { SpecialDraft } from './draft'

/** Все заведения сети — на Пхукете; предпросмотр считает дни так же, как сервер. */
const TIMEZONE = 'Asia/Bangkok'

/**
 * Предпросмотр словами сервера: те же функции контрактов, что соберут сообщение и карточку.
 * Чек — «сейчас», заведение — первое, из которого гость переходит в другое.
 */
export const previewContext = (
  offer: CreateOfferInput,
  draft: SpecialDraft,
  venues: OfferVenues['items'],
  lang: SpecialLang,
  now: Date,
): SpecialContext | null => {
  const reward = specialReward(offer.reward)

  if (reward === null) {
    return null
  }
  const nameOf = (id: string | undefined): string =>
    venues.find((venue) => venue.tenantId === id)?.brandName ?? ''
  const buyer = draft.buyIn.find((id) => id !== draft.validIn) ?? draft.buyIn[0]

  return {
    reward,
    period: specialPeriod(reward, now, TIMEZONE),
    venue: nameOf(buyer),
    ...(draft.validIn === SAME_VENUE || draft.validIn === buyer
      ? {}
      : { validIn: nameOf(draft.validIn) }),
    timezone: TIMEZONE,
    now,
    lang,
  }
}
