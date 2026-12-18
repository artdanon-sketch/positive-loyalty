import { describe, expect, it } from 'vitest'

import { CreateOfferInput } from './offer-admin.js'
import { offerName, offerTitle } from './offer.js'
import { tillGiftOf } from './pos-grant.js'
import {
  SPECIAL_LANGS,
  defaultSpecialText,
  renderSpecial,
  specialIssuedText,
  specialLang,
  specialOfferTexts,
  specialOpen,
  specialPeriod,
  specialReminderText,
  specialTerms,
  unknownTokens,
} from './special-offer.js'
import type { SpecialContext, SpecialReward } from './special-offer.js'

const TZ = 'Asia/Bangkok'
/** Среда, 16 декабря 2026, 20:41 на Пхукете. */
const EVENING = new Date('2026-12-16T13:41:00Z')

const reward = (patch: Partial<SpecialReward> = {}): SpecialReward => ({
  kind: 'GIFT_CODE',
  gift: { kind: 'FIXED_OFF', amount: 15_000 },
  validityDays: 2,
  use: { startsInDays: 1, minCheck: 50_000 },
  ...patch,
})

const context = (patch: Partial<SpecialContext> = {}): SpecialContext => {
  const own = patch.reward ?? reward()
  return {
    reward: own,
    period: specialPeriod(own, EVENING, TZ),
    venue: 'Kefir',
    timezone: TZ,
    now: EVENING,
    lang: 'ru',
    ...patch,
  }
}

const iso = (period: { startsAt: Date; expiresAt: Date; remindAt: Date | null }) => ({
  from: period.startsAt.toISOString(),
  to: period.expiresAt.toISOString(),
  remind: period.remindAt?.toISOString() ?? null,
})

describe('Когда действует спецпредложение', () => {
  it('«ЗАВТРА, 2 ДНЯ» — ЗАВТРА И ПОСЛЕЗАВТРА ЦЕЛИКОМ, А НЕ 48 ЧАСОВ ОТ ЧЕКА', () => {
    expect(iso(specialPeriod(reward(), EVENING, TZ))).toEqual({
      from: '2026-12-16T17:00:00.000Z', // 17.12 00:00 на Пхукете
      to: '2026-12-18T16:59:59.000Z', // 18.12 23:59:59
      remind: '2026-12-18T04:00:00.000Z', // 18.12 11:00
    })
  })

  it('день считается по часам заведения: 00:30 на Пхукете — уже 17-е, хотя в UTC ещё 16-е', () => {
    const period = specialPeriod(reward(), new Date('2026-12-16T17:30:00Z'), TZ)
    expect(iso(period).from).toBe('2026-12-17T17:00:00.000Z')
  })

  it('«сразу» действует с самого чека, один день — до полуночи и без напоминания', () => {
    const period = specialPeriod(reward({ validityDays: 1, use: { startsInDays: 0 } }), EVENING, TZ)
    expect(iso(period)).toEqual({
      from: EVENING.toISOString(),
      to: '2026-12-16T16:59:59.000Z',
      remind: null,
    })
  })

  it('ДНИ, КОГДА ПРИЙТИ НЕЛЬЗЯ, НЕ СЧИТАЮТСЯ: по будням за пятницу — понедельник и вторник', () => {
    const friday = new Date('2026-12-18T10:00:00Z')
    const period = specialPeriod(
      reward({ use: { startsInDays: 1, weekdays: [1, 2, 3, 4, 5] } }),
      friday,
      TZ,
    )
    expect(iso(period)).toEqual({
      from: '2026-12-20T17:00:00.000Z',
      to: '2026-12-22T16:59:59.000Z',
      remind: '2026-12-22T04:00:00.000Z',
    })
  })

  it('«сразу», но сегодняшние часы прошли — начинается завтра', () => {
    const period = specialPeriod(
      reward({
        validityDays: 1,
        use: { startsInDays: 0, timeWindow: { from: '12:00', to: '17:00' } },
      }),
      EVENING,
      TZ,
    )
    expect(iso(period).from).toBe('2026-12-16T17:00:00.000Z')
  })

  it('часы и дни недели — по часам заведения, окно полуоткрытое и через полночь', () => {
    const use = { startsInDays: 0, timeWindow: { from: '12:00', to: '17:00' } }
    expect(specialOpen(use, new Date('2026-12-16T05:00:00Z'), TZ)).toBe(true) // 12:00
    expect(specialOpen(use, new Date('2026-12-16T10:00:00Z'), TZ)).toBe(false) // 17:00
    expect(specialOpen({ startsInDays: 0, weekdays: [4] }, EVENING, TZ)).toBe(false)
    expect(specialOpen({ startsInDays: 0, weekdays: [3] }, EVENING, TZ)).toBe(true)
    const night = { startsInDays: 0, timeWindow: { from: '22:00', to: '02:00' } }
    expect(specialOpen(night, new Date('2026-12-16T18:00:00Z'), TZ)).toBe(true) // 01:00
    expect(specialOpen(night, EVENING, TZ)).toBe(false)
  })

  it('битая таймзона не роняет кассу', () => {
    expect(iso(specialPeriod(reward(), EVENING, 'Mars/Base'))).toEqual(
      iso(specialPeriod(reward(), EVENING, TZ)),
    )
  })
})

describe('Что читает гость', () => {
  it('сообщение после чека', () => {
    expect(specialIssuedText(context())).toBe(
      'Спасибо, что были в Kefir! 🎁\nЗавтра и послезавтра у вас скидка ฿150 на чек от ฿500.\nПокажите карту на кассе, кассир применит сам.',
    )
  })

  it('КУПИЛ В ОДНОМ, СКИДКА В ДРУГОМ — гость видит оба заведения, на трёх языках', () => {
    const cross = { validIn: 'ThaiNuki' }
    expect(specialIssuedText(context(cross))).toContain(
      'были в Kefir! 🎁\nЗавтра и послезавтра у вас скидка ฿150 в ThaiNuki на чек от ฿500',
    )
    for (const lang of SPECIAL_LANGS) {
      expect(specialIssuedText(context({ ...cross, lang }))).toMatch(/Kefir[^]*ThaiNuki/)
      expect(specialReminderText(context({ ...cross, lang }))).toContain('ThaiNuki')
    }
  })

  it('без чека-минимума о нём ни слова — ни на одном языке', () => {
    const open = reward({ use: { startsInDays: 1 } })
    for (const lang of SPECIAL_LANGS) {
      const text = specialIssuedText(context({ reward: open, lang }))
      expect(text).not.toContain('฿0')
      expect(text).not.toMatch(/[{}]/)
    }
  })

  it('напоминание в последний день и на трёх языках без пустых мест', () => {
    const now = new Date('2026-12-18T04:00:00Z')
    expect(specialReminderText(context({ now }))).toBe(
      'Сегодня последний день в Kefir: скидка ฿150. Покажите карту на кассе.',
    )
    for (const lang of SPECIAL_LANGS) {
      expect(specialReminderText(context({ now, lang }))).not.toMatch(/[{}]/)
    }
  })

  it('текст владельца: подстановки по-русски и по-английски, регистр неважен', () => {
    const own = reward({
      message: { reminder: true, texts: { ru: 'Ждём! {Что дарим} до {UNTIL}, чек от {чек от}' } },
    })
    expect(specialIssuedText(context({ reward: own }))).toBe(
      'Ждём! Скидка ฿150 до 18 декабря, чек от ฿500',
    )
  })

  it('подставленное значение не разбирается второй раз: скобки и $& в имени заведения безопасны', () => {
    expect(renderSpecial('{venue}', context({ venue: 'A$& {gift}' }))).toBe('A$& {gift}')
  })

  it('строка условий в кошельке: до начала — когда, после — до какого числа', () => {
    expect(specialTerms(context())).toBe('На чек от ฿500, завтра и послезавтра')
    expect(specialTerms(context({ now: new Date('2026-12-17T05:00:00Z') }))).toBe(
      'На чек от ฿500, до 18 декабря включительно',
    )
    expect(specialTerms(context({ lang: 'en', now: new Date('2026-12-17T05:00:00Z') }))).toBe(
      'On a bill of ฿500+, until 18 December',
    )
  })

  it('китайцу — по-английски, незнакомому языку — по-русски', () => {
    expect(specialLang('zh')).toBe('en')
    expect(specialLang('th-TH')).toBe('th')
    expect(specialLang('fr')).toBe('ru')
  })

  it('опечатка в подстановке не сохраняется: гость увидел бы скобки', () => {
    expect(unknownTokens('{когда} и {кагда}')).toEqual(['{кагда}'])
    const input = {
      type: 'PROMO_ON_CHECK',
      title: 'Вернитесь завтра',
      limits: { minCheck: 80_000 },
      reward: reward({ message: { reminder: true, texts: { en: 'Hi {gfit}' } } }),
    }
    expect(CreateOfferInput.safeParse(input).success).toBe(false)
    expect(CreateOfferInput.safeParse({ ...input, reward: reward() }).success).toBe(true)
  })

  it('предпросмотр начинается с нашего текста', () => {
    expect(defaultSpecialText({ startsInDays: 1 }, 'ru')).not.toContain('{чек от}')
  })
})

describe('Названия и касса', () => {
  const texts = specialOfferTexts('Вернитесь завтра', reward())

  it('гостю и кассиру — что дарим, владельцу — как он назвал', () => {
    expect(offerTitle(texts, 'ru')).toBe('Скидка ฿150')
    expect(offerTitle(texts, 'en')).toBe('฿150 off')
    expect(offerName(texts, 'ru')).toBe('Вернитесь завтра')
    expect(offerName({ title: { ru: 'Десерт' } }, 'ru')).toBe('Десерт')
  })

  it('чек от — из условий использования, а не порог, за который выдали', () => {
    expect(tillGiftOf(reward())).toEqual({ kind: 'FIXED_OFF', amount: 15_000, minCheck: 50_000 })
  })

  it('блюдо из витрины уходит кассе ссылкой на позицию', () => {
    const id = '6d1c2f4e-0a6b-4c8d-9e1f-2a3b4c5d6e7f'
    expect(
      tillGiftOf(reward({ gift: { kind: 'FREE_ITEM', itemName: 'Том-ям', catalogItemId: id } })),
    ).toEqual({ kind: 'FREE_ITEM', itemName: 'Том-ям', minCheck: 50_000, rewardId: id })
  })
})
