import { describe, expect, it } from 'vitest'

import { freeCheck, isCross, likeSpecial, newSpecial, specialOffer } from './draft'
import type { SpecialDraft } from './draft'

const KEFIR = '11111111-1111-4111-8111-111111111111'
const THAI = '22222222-2222-4222-8222-222222222222'
const DISH = '33333333-3333-4333-8333-333333333333'
const VENUES = [
  { tenantId: KEFIR, brandName: 'Kefir', current: true, dishes: [] },
  {
    tenantId: THAI,
    brandName: 'ThaiNuki',
    current: false,
    dishes: [{ id: DISH, name: 'Том-ям' }],
  },
]

const draft = (patch: Partial<SpecialDraft> = {}): SpecialDraft => ({
  ...newSpecial(KEFIR, 'Вернитесь завтра'),
  ...patch,
})
const offerOf = (patch: Partial<SpecialDraft> = {}) => {
  const checked = specialOffer(draft(patch), VENUES, 'NOW')
  if (!checked.ok) throw new Error(checked.problem)
  return checked.offer
}
const problemOf = (patch: Partial<SpecialDraft>): string | null => {
  const checked = specialOffer(draft(patch), VENUES, 'NOW')
  return checked.ok ? null : checked.problem
}

describe('Спецпредложение: форма → правила', () => {
  it('ПРИМЕР ВЛАДЕЛЬЦА — ГОТОВАЯ ФОРМА: купил на ฿800, завтра скидка ฿150, 2 дня', () => {
    expect(offerOf()).toEqual({
      type: 'PROMO_ON_CHECK',
      title: 'Вернитесь завтра',
      audience: { kind: 'ALL' },
      schedule: {},
      limits: { minCheck: 80_000, perGuestQty: 1 },
      reward: {
        kind: 'GIFT_CODE',
        gift: { kind: 'FIXED_OFF', amount: 15_000 },
        validityDays: 2,
        use: { startsInDays: 1, minCheck: 50_000 },
        message: { reminder: true },
      },
      stackable: true,
      priority: 100,
      launch: 'NOW',
      buyIn: [KEFIR],
    })
  })

  it('купил в Kefir — скидка в ThaiNuki; блюдо — из витрины ThaiNuki', () => {
    const offer = offerOf({ validIn: THAI, giftKind: 'FREE_ITEM', dishId: DISH })
    expect(offer.validIn).toBe(THAI)
    expect(offer.reward).toMatchObject({
      gift: { kind: 'FREE_ITEM', itemName: 'Том-ям', catalogItemId: DISH },
    })
    expect(isCross(draft({ validIn: THAI }))).toBe(true)
    expect(isCross(draft({ validIn: KEFIR }))).toBe(false)
  })

  it('что поправить — первая проблема по порядку полей', () => {
    expect(problemOf({ minPaid: '' })).toBe('minPaid')
    expect(problemOf({ giftAmount: '0' })).toBe('giftAmount')
    expect(problemOf({ giftKind: 'FREE_ITEM' })).toBe('dish')
    expect(problemOf({ giftKind: 'FREE_ITEM', buyIn: [KEFIR, THAI] })).toBe('dishVenue')
    expect(problemOf({ useMinCheck: 'много' })).toBe('useMinCheck')
    expect(problemOf({ start: 'LATER', startsInDays: '0' })).toBe('startsInDays')
    expect(problemOf({ weekdays: [] })).toBe('weekdays')
    expect(problemOf({ timeFrom: '12:00' })).toBe('timeWindow')
    expect(problemOf({ buyIn: [] })).toBe('buyIn')
    expect(problemOf({ endsOn: '2020-01-01' })).toBe('endsOn')
    expect(problemOf({ texts: { ru: 'Привет {кагда}', en: '', th: '' } })).toBe('text')
    // Лимит на гостя можно не ставить, пока скидка действует там же, где купили.
    expect(problemOf({ perGuestQty: '' })).toBeNull()
    expect(problemOf({ perGuestQty: '', validIn: THAI })).toBe('perGuestQty')
  })

  it('подсказка «чек станет бесплатным» — пока порог не больше скидки', () => {
    expect(freeCheck(draft({ useMinCheck: '' }))).toBe(15_000)
    expect(freeCheck(draft({ useMinCheck: '150' }))).toBe(15_000)
    expect(freeCheck(draft())).toBeNull()
    expect(freeCheck(draft({ giftKind: 'PERCENT_OFF', useMinCheck: '' }))).toBeNull()
  })

  it('«СДЕЛАТЬ ПОХОЖЕЕ» ВОЗВРАЩАЕТ ТЕ ЖЕ ПРАВИЛА', () => {
    const source = offerOf({
      validIn: THAI,
      giftKind: 'PERCENT_OFF',
      giftMaxDiscount: '300',
      start: 'LATER',
      weekdays: [1, 2],
      timeFrom: '12:00',
      timeTo: '17:00',
      totalQty: '300',
      texts: { ru: 'Ждём {когда}!', en: '', th: '' },
      reminder: false,
    })
    const copy = likeSpecial(
      {
        title: source.title,
        rules: { limits: source.limits, reward: source.reward, schedule: source.schedule },
        flow: { buyIn: 'Kefir', validIn: 'ThaiNuki' },
      },
      KEFIR,
      VENUES,
    )
    expect(copy).not.toBeNull()
    expect(specialOffer(copy ?? draft(), VENUES, 'NOW')).toEqual({ ok: true, offer: source })
  })
})
