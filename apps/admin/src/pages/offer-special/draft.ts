import { SPECIAL_TEXT_MAX, unknownTokens } from '@positive/contracts'
import type {
  AdminOfferCard,
  CreateOfferInput,
  GiftValue,
  OfferVenues,
  SpecialLang,
} from '@positive/contracts'

import { bahtToMinor } from '../../shared/format/baht-input'

/**
 * Черновик спецпредложения и его перевод в правила. docs/02, раздел 5.3.1.
 *
 * Поля — строки, как их ввёл человек; в сатанги и числа переводится только здесь. Одна
 * проблема за раз, первая по порядку полей; сервер проверяет те же правила сам.
 */

export type SpecialStart = 'NOW' | 'TOMORROW' | 'LATER'
export type SpecialGift = GiftValue['kind']

/** «Там же, где купил» — в поле «Где действует». */
export const SAME_VENUE = 'SAME'

export interface SpecialDraft {
  readonly title: string
  /** Сколько гость заплатил деньгами, ฿. */
  readonly minPaid: string
  readonly giftKind: SpecialGift
  readonly giftAmount: string
  readonly giftPercent: string
  readonly giftMaxDiscount: string
  /** Позиция витрины того заведения, которое дарит. */
  readonly dishId: string
  /** Чек от, чтобы воспользоваться. Пусто — любой. */
  readonly useMinCheck: string
  readonly start: SpecialStart
  readonly startsInDays: string
  readonly validityDays: string
  /** ISO: 1 — понедельник. */
  readonly weekdays: readonly number[]
  readonly timeFrom: string
  readonly timeTo: string
  readonly buyIn: readonly string[]
  /** tenantId или SAME_VENUE. */
  readonly validIn: string
  readonly perGuestQty: string
  readonly totalQty: string
  /** ГГГГ-ММ-ДД. Пусто — без конца. */
  readonly endsOn: string
  /** Пусто — текст по умолчанию. */
  readonly texts: Readonly<Record<SpecialLang, string>>
  readonly reminder: boolean
}

export type SpecialProblem =
  | 'title'
  | 'minPaid'
  | 'giftAmount'
  | 'giftPercent'
  | 'giftMaxDiscount'
  | 'dish'
  | 'dishVenue'
  | 'useMinCheck'
  | 'startsInDays'
  | 'validityDays'
  | 'weekdays'
  | 'timeWindow'
  | 'buyIn'
  | 'perGuestQty'
  | 'totalQty'
  | 'endsOn'
  | 'text'

export type SpecialCheck =
  | { readonly ok: true; readonly offer: CreateOfferInput }
  | { readonly ok: false; readonly problem: SpecialProblem }

const ALL_DAYS: readonly number[] = [1, 2, 3, 4, 5, 6, 7]

/** Пример владельца: «купил на 800 — завтра скидка 150, действует 2 дня». */
export const newSpecial = (venueId: string, title: string): SpecialDraft => ({
  title,
  minPaid: '800',
  giftKind: 'FIXED_OFF',
  giftAmount: '150',
  giftPercent: '10',
  giftMaxDiscount: '',
  dishId: '',
  useMinCheck: '500',
  start: 'TOMORROW',
  startsInDays: '3',
  validityDays: '2',
  weekdays: ALL_DAYS,
  timeFrom: '',
  timeTo: '',
  buyIn: [venueId],
  validIn: SAME_VENUE,
  perGuestQty: '1',
  totalQty: '',
  endsOn: '',
  texts: { ru: '', en: '', th: '' },
  reminder: true,
})

const PHUKET_OFFSET = '+07:00'
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/

const bahtText = (minor: number | null | undefined): string =>
  minor === null || minor === undefined ? '' : String(minor / 100)

const countText = (count: number | null | undefined): string =>
  count === null || count === undefined ? '' : String(count)

/** «Сделать похожее»: правила готового предложения — обратно в поля. */
export const likeSpecial = (
  card: Pick<AdminOfferCard, 'title' | 'rules' | 'flow'>,
  venueId: string,
  venues: OfferVenues['items'],
): SpecialDraft | null => {
  const reward = card.rules?.reward

  if (card.rules === undefined || reward?.kind !== 'GIFT_CODE' || reward.use === undefined) {
    return null
  }
  const { gift, use, message } = reward
  const { limits } = card.rules
  const blank = newSpecial(venueId, card.title ?? '')
  const idOf = (name: string | undefined): string | undefined =>
    venues.find((venue) => venue.brandName === name)?.tenantId

  return {
    ...blank,
    minPaid: bahtText(limits.minCheck),
    giftKind: gift.kind,
    giftAmount: gift.kind === 'FIXED_OFF' ? bahtText(gift.amount) : '',
    giftPercent: gift.kind === 'PERCENT_OFF' ? String(gift.percent) : blank.giftPercent,
    giftMaxDiscount: gift.kind === 'PERCENT_OFF' ? bahtText(gift.maxDiscount) : '',
    dishId: gift.kind === 'FREE_ITEM' ? (gift.catalogItemId ?? '') : '',
    useMinCheck: bahtText(use.minCheck),
    start: use.startsInDays === 0 ? 'NOW' : use.startsInDays === 1 ? 'TOMORROW' : 'LATER',
    startsInDays: use.startsInDays > 1 ? String(use.startsInDays) : blank.startsInDays,
    validityDays: String(reward.validityDays),
    weekdays: use.weekdays ?? ALL_DAYS,
    timeFrom: use.timeWindow?.from ?? '',
    timeTo: use.timeWindow?.to ?? '',
    buyIn: [idOf(card.flow?.buyIn) ?? venueId],
    validIn: idOf(card.flow?.validIn) ?? SAME_VENUE,
    perGuestQty: countText(limits.perGuestQty),
    totalQty: countText(limits.totalQty),
    texts: {
      ru: message?.texts?.ru ?? '',
      en: message?.texts?.en ?? '',
      th: message?.texts?.th ?? '',
    },
    reminder: message?.reminder ?? false,
  }
}

/** Кто дарит: выбранное место скидки, а «там же» — единственное место покупки. */
export const giverOf = (draft: SpecialDraft): string | null =>
  draft.validIn !== SAME_VENUE
    ? draft.validIn
    : draft.buyIn.length === 1
      ? (draft.buyIn[0] ?? null)
      : null

/** Скидка хоть где-то действует не там, где купили: текст сообщения другой. */
export const isCross = (draft: SpecialDraft): boolean =>
  draft.validIn !== SAME_VENUE && draft.buyIn.some((id) => id !== draft.validIn)

/**
 * Без порога при использовании чек на сумму скидки гость не платит вовсе. Возвращает эту
 * сумму, чтобы подсказка говорила числом, или null — порог есть и он больше скидки.
 */
export const freeCheck = (draft: SpecialDraft): number | null => {
  if (draft.giftKind !== 'FIXED_OFF') {
    return null
  }
  const amount = bahtToMinor(draft.giftAmount)
  const min = bahtToMinor(draft.useMinCheck)

  return amount !== null && (min === null || min <= amount) ? amount : null
}

const whole = (value: string, min: number, max: number): number | null => {
  const trimmed = value.trim()
  const number = /^\d{1,6}$/.test(trimmed) ? Number(trimmed) : Number.NaN

  return number >= min && number <= max ? number : null
}

/** Пустое поле — «без ограничения» (null), мусор — проблема. */
const optional = (
  value: string,
  parse: (text: string) => number | null,
): { readonly value: number | null } | null => {
  if (value.trim() === '') {
    return { value: null }
  }
  const parsed = parse(value)

  return parsed === null ? null : { value: parsed }
}

const giftOf = (draft: SpecialDraft, venues: OfferVenues['items']): GiftValue | SpecialProblem => {
  switch (draft.giftKind) {
    case 'FIXED_OFF': {
      const amount = bahtToMinor(draft.giftAmount)

      return amount === null ? 'giftAmount' : { kind: 'FIXED_OFF', amount }
    }
    case 'PERCENT_OFF': {
      const percent = whole(draft.giftPercent, 1, 100)
      const cap = optional(draft.giftMaxDiscount, bahtToMinor)

      if (percent === null) {
        return 'giftPercent'
      }
      return cap === null
        ? 'giftMaxDiscount'
        : { kind: 'PERCENT_OFF', percent, maxDiscount: cap.value }
    }
    case 'FREE_ITEM': {
      const giver = giverOf(draft)

      if (giver === null) {
        return 'dishVenue'
      }
      const dish = venues
        .find((venue) => venue.tenantId === giver)
        ?.dishes.find((item) => item.id === draft.dishId)

      return dish === undefined
        ? 'dish'
        : { kind: 'FREE_ITEM', itemName: dish.name, catalogItemId: dish.id }
    }
  }
}

const bad = (problem: SpecialProblem): SpecialCheck => ({ ok: false, problem })

export const specialOffer = (
  draft: SpecialDraft,
  venues: OfferVenues['items'],
  launch: 'NOW' | 'DRAFT',
): SpecialCheck => {
  const minPaid = bahtToMinor(draft.minPaid)

  if (minPaid === null) {
    return bad('minPaid')
  }
  const title = draft.title.trim()

  if (title.length < 2 || title.length > 80) {
    return bad('title')
  }
  const gift = giftOf(draft, venues)

  if (typeof gift === 'string') {
    return bad(gift)
  }
  const useMin = optional(draft.useMinCheck, bahtToMinor)

  if (useMin === null) {
    return bad('useMinCheck')
  }
  const startsInDays =
    draft.start === 'NOW' ? 0 : draft.start === 'TOMORROW' ? 1 : whole(draft.startsInDays, 1, 60)

  if (startsInDays === null) {
    return bad('startsInDays')
  }
  const validityDays = whole(draft.validityDays, 1, 90)

  if (validityDays === null) {
    return bad('validityDays')
  }
  if (draft.weekdays.length === 0) {
    return bad('weekdays')
  }
  const from = draft.timeFrom.trim()
  const to = draft.timeTo.trim()
  const hours = from !== '' || to !== ''

  if (hours && (!CLOCK.test(from) || !CLOCK.test(to) || from === to)) {
    return bad('timeWindow')
  }
  if (draft.buyIn.length === 0) {
    return bad('buyIn')
  }
  const qty = (value: string): number | null => whole(value, 1, 100_000)
  const perGuest = optional(draft.perGuestQty, qty)

  // Между заведениями лимит на гостя обязателен: этого требует условие партнёрства.
  if (perGuest === null || (perGuest.value === null && isCross(draft))) {
    return bad('perGuestQty')
  }
  const total = optional(draft.totalQty, qty)

  if (total === null) {
    return bad('totalQty')
  }
  const endsOn = draft.endsOn.trim()
  const endsAt = `${endsOn}T23:59:59${PHUKET_OFFSET}`

  if (endsOn !== '' && !(Date.parse(endsAt) > Date.now())) {
    return bad('endsOn')
  }
  const texts = Object.fromEntries(
    Object.entries(draft.texts)
      .map(([lang, text]) => [lang, text.trim()] as const)
      .filter(([, text]) => text !== ''),
  )

  if (
    Object.values(texts).some(
      (text) => text.length > SPECIAL_TEXT_MAX || unknownTokens(text).length > 0,
    )
  ) {
    return bad('text')
  }
  const days = [...draft.weekdays].sort((a, b) => a - b)

  return {
    ok: true,
    offer: {
      type: 'PROMO_ON_CHECK',
      title,
      audience: { kind: 'ALL' },
      schedule: endsOn === '' ? {} : { endsAt },
      limits: {
        minCheck: minPaid,
        ...(perGuest.value === null ? {} : { perGuestQty: perGuest.value }),
        ...(total.value === null ? {} : { totalQty: total.value }),
      },
      reward: {
        kind: 'GIFT_CODE',
        gift,
        validityDays,
        use: {
          startsInDays,
          ...(useMin.value === null ? {} : { minCheck: useMin.value }),
          // Все семь дней — то же, что никакого ограничения.
          ...(days.length === 7 ? {} : { weekdays: days }),
          ...(hours ? { timeWindow: { from, to } } : {}),
        },
        message: {
          reminder: draft.reminder,
          ...(Object.keys(texts).length === 0 ? {} : { texts }),
        },
      },
      stackable: true,
      priority: 100,
      launch,
      buyIn: [...draft.buyIn],
      ...(draft.validIn === SAME_VENUE ? {} : { validIn: draft.validIn }),
    },
  }
}
