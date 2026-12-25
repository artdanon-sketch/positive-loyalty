import type { GiftValue, OfferReward } from './offer-rules.js'
import type { OfferI18n } from './offer.js'

/**
 * Спецпредложение: «купил на ฿800 — завтра скидка ฿150, действует 2 дня». docs/02, раздел 5.3.1.
 *
 * ЭТО ПРОМОКОД ЗА ЧЕК (PROMO_ON_CHECK), У КОТОРОГО ЗАДАНЫ УСЛОВИЯ ИСПОЛЬЗОВАНИЯ (`reward.use`).
 * Отдельного вида акции не заводим: выдача, лимиты, погашение и отмена у них общие.
 *
 * ЗДЕСЬ — ДНИ И СЛОВА. Одни и те же функции зовут сервер (сообщение гостю, карточка в
 * кошельке) и живой предпросмотр бэк-офиса: предпросмотр, собранный своими словами,
 * однажды разошёлся бы с тем, что пришло гостю.
 */

export type SpecialReward = Extract<OfferReward, { kind: 'GIFT_CODE' }> & {
  readonly use: NonNullable<Extract<OfferReward, { kind: 'GIFT_CODE' }>['use']>
}

/** Награда спецпредложения или null — обычный промокод за чек, кэшбэк, что угодно другое. */
export const specialReward = (reward: OfferReward | null | undefined): SpecialReward | null =>
  reward?.kind === 'GIFT_CODE' && reward.use !== undefined ? (reward as SpecialReward) : null

// ─── Дни ─────────────────────────────────────────────────────────────────────

/** Битая таймзона в данных не должна ронять кассу: все заведения сети — в этом поясе. */
const FALLBACK_TIMEZONE = 'Asia/Bangkok'
const DAY_MS = 24 * 60 * 60 * 1000
/** Дальше четырёх месяцев разрешённый день не ищем: за это время проходят все дни недели. */
const SEARCH_DAYS = 120

interface LocalTime {
  /** ГГГГ-ММ-ДД по часам заведения. */
  readonly day: string
  /** Минуты от полуночи. */
  readonly minutes: number
}

export const localTime = (at: Date, timezone: string): LocalTime => {
  const read = (zone: string): LocalTime => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(at)
    const part = (type: string): string => parts.find((item) => item.type === type)?.value ?? ''

    return {
      day: `${part('year')}-${part('month')}-${part('day')}`,
      minutes: Number(part('hour')) * 60 + Number(part('minute')),
    }
  }

  try {
    return read(timezone)
  } catch {
    return read(FALLBACK_TIMEZONE)
  }
}

export const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

/** Сколько дней от `from` до `to`. */
const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)

/** ISO: 1 — понедельник, 7 — воскресенье. */
const weekdayOf = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay() || 7

/** Момент «этот день, столько-то минут» по часам заведения. */
export const zonedMoment = (day: string, minutes: number, timezone: string): Date => {
  const wanted = Date.parse(`${day}T00:00:00Z`) + minutes * 60_000
  const shown = localTime(new Date(wanted), timezone)
  const offset = Date.parse(`${shown.day}T00:00:00Z`) + shown.minutes * 60_000 - wanted

  return new Date(wanted - offset)
}

const clockMinutes = (value: string): number =>
  Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5))

type Use = SpecialReward['use']

/** Внутри ли часов. Окно полуоткрытое [с, до); через полночь — два отрезка. */
const inHours = (window: NonNullable<Use['timeWindow']>, minutes: number): boolean => {
  const from = clockMinutes(window.from)
  const to = clockMinutes(window.to)

  return from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to
}

export interface SpecialPeriod {
  readonly startsAt: Date
  /** Последняя секунда последнего дня: касса печатает дату этого момента как «до». */
  readonly expiresAt: Date
  /** Когда напомнить о последнем дне; null — напоминать незачем (день выдачи и есть последний). */
  readonly remindAt: Date | null
}

/** Во сколько напоминаем о последнем дне: гость ещё решает, где обедать. */
const REMIND_MINUTES = 11 * 60

/**
 * Когда действует предложение, выданное в момент `at`.
 *
 * СЧИТАЕМ КАЛЕНДАРНЫМИ ДНЯМИ ЗАВЕДЕНИЯ, а не сутками от чека: «завтра, два дня» для гостя,
 * поужинавшего в девять вечера, — это завтра и послезавтра целиком.
 *
 * ДЕНЬ, В КОТОРЫЙ ПРИЙТИ НЕЛЬЗЯ, НЕ СЧИТАЕТСЯ. Скидка «по будням» за пятничный чек начнётся
 * в понедельник: иначе она сгорела бы за выходные, не начавшись.
 */
export const specialPeriod = (
  reward: Pick<SpecialReward, 'use' | 'validityDays'>,
  at: Date,
  timezone: string,
): SpecialPeriod => {
  const { use } = reward
  const now = localTime(at, timezone)
  const first = addDays(now.day, use.startsInDays)
  const days: string[] = []

  for (let step = 0; step < SEARCH_DAYS && days.length < reward.validityDays; step += 1) {
    const day = addDays(first, step)

    if (use.weekdays !== undefined && !use.weekdays.includes(weekdayOf(day))) {
      continue
    }

    // «Сразу», но сегодняшние часы уже прошли — сегодня воспользоваться нельзя.
    if (day === now.day && use.timeWindow !== undefined) {
      const from = clockMinutes(use.timeWindow.from)
      const to = clockMinutes(use.timeWindow.to)

      if (from < to && now.minutes >= to) {
        continue
      }
    }

    days.push(day)
  }

  const start = days[0] ?? first
  const last = days[days.length - 1] ?? first
  const remindAt = zonedMoment(last, REMIND_MINUTES, timezone)

  return {
    startsAt: start === now.day ? at : zonedMoment(start, 0, timezone),
    expiresAt: new Date(zonedMoment(addDays(last, 1), 0, timezone).getTime() - 1000),
    remindAt: last === now.day ? null : remindAt,
  }
}

/** Можно ли воспользоваться сейчас: день недели и часы. Срок проверяют отдельно. */
export const specialOpen = (use: Use, at: Date, timezone: string): boolean => {
  const local = localTime(at, timezone)

  return (
    (use.weekdays === undefined || use.weekdays.includes(weekdayOf(local.day))) &&
    (use.timeWindow === undefined || inHours(use.timeWindow, local.minutes))
  )
}

// ─── Слова ───────────────────────────────────────────────────────────────────

export const SPECIAL_LANGS = ['ru', 'en', 'th'] as const
export type SpecialLang = (typeof SPECIAL_LANGS)[number]

/** Язык гостя → язык текста. Китайский текста не имеет: англоязычный ему понятнее русского. */
export const specialLang = (locale: string): SpecialLang => {
  const short = locale.slice(0, 2).toLowerCase()

  return (SPECIAL_LANGS as readonly string[]).includes(short)
    ? (short as SpecialLang)
    : short === 'zh'
      ? 'en'
      : 'ru'
}

const NUMBER: Readonly<Record<SpecialLang, string>> = { ru: 'ru-RU', en: 'en-US', th: 'en-US' }
const DATE: Readonly<Record<SpecialLang, string>> = {
  ru: 'ru-RU',
  en: 'en-GB',
  // Без буддийского календаря: год в тексте не пишем, а номер дня и месяц те же.
  th: 'th-TH-u-ca-gregory',
}

/** «฿1 500» — суммы в текстах спецпредложения. */
export const specialBaht = (minor: number, lang: SpecialLang): string =>
  `฿${new Intl.NumberFormat(NUMBER[lang], { maximumFractionDigits: 2 }).format(minor / 100)}`

/** «17 декабря», «17 December», «17 ธันวาคม». */
export const dateWords = (day: string, lang: SpecialLang): string =>
  new Intl.DateTimeFormat(DATE[lang], { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(
    new Date(`${day}T00:00:00Z`),
  )

/** «скидка ฿150» — так, чтобы встало в середину предложения. */
export const giftWords = (gift: GiftValue, lang: SpecialLang): string => {
  switch (gift.kind) {
    case 'FIXED_OFF': {
      const amount = specialBaht(gift.amount, lang)
      return { ru: `скидка ${amount}`, en: `${amount} off`, th: `ส่วนลด ${amount}` }[lang]
    }
    case 'PERCENT_OFF': {
      const percent = `${String(gift.percent)}%`
      const base = { ru: `скидка ${percent}`, en: `${percent} off`, th: `ส่วนลด ${percent}` }[lang]

      if (gift.maxDiscount === null) {
        return base
      }

      const max = specialBaht(gift.maxDiscount, lang)
      return {
        ru: `${base} (до ${max})`,
        en: `${base} (up to ${max})`,
        th: `${base} (สูงสุด ${max})`,
      }[lang]
    }
    case 'FREE_ITEM':
      return {
        ru: `${gift.itemName} в подарок`,
        en: `${gift.itemName} as a gift`,
        th: `ฟรี ${gift.itemName}`,
      }[lang]
  }
}

const capital = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1)

/** «завтра и послезавтра», «сегодня», «с 20 по 25 декабря» — от дня, когда читают. */
const whenWords = (
  period: Pick<SpecialPeriod, 'startsAt' | 'expiresAt'>,
  now: Date,
  timezone: string,
  lang: SpecialLang,
): string => {
  const today = localTime(now, timezone).day
  const first = localTime(period.startsAt, timezone).day
  const last = localTime(period.expiresAt, timezone).day
  const from = daysBetween(today, first)
  const to = daysBetween(today, last)

  const near: Readonly<Record<string, Readonly<Record<SpecialLang, string>>>> = {
    '0-0': { ru: 'сегодня', en: 'today', th: 'วันนี้' },
    '0-1': { ru: 'сегодня и завтра', en: 'today and tomorrow', th: 'วันนี้และพรุ่งนี้' },
    '1-1': { ru: 'завтра', en: 'tomorrow', th: 'พรุ่งนี้' },
    '1-2': {
      ru: 'завтра и послезавтра',
      en: 'tomorrow and the day after',
      th: 'พรุ่งนี้และมะรืนนี้',
    },
  }
  const words = near[`${String(from)}-${String(to)}`]

  if (words !== undefined) {
    return words[lang]
  }

  if (first === last) {
    return { ru: '', en: 'on ', th: 'วันที่ ' }[lang] + dateWords(first, lang)
  }

  const a = dateWords(first, lang)
  const b = dateWords(last, lang)
  return { ru: `с ${a} по ${b}`, en: `from ${a} to ${b}`, th: `วันที่ ${a} ถึง ${b}` }[lang]
}

/**
 * Подстановки в тексте владельца. Пишутся по-русски или по-английски — в любом тексте:
 * владелец правит тайский текст, не переключая язык бэк-офиса.
 */
export const SPECIAL_TOKENS = {
  gift: ['{что дарим}', '{gift}'],
  when: ['{когда}', '{when}'],
  until: ['{до какого числа}', '{until}'],
  min: ['{чек от}', '{min}'],
  venue: ['{заведение}', '{venue}'],
  where: ['{где действует}', '{where}'],
} as const

export type SpecialToken = keyof typeof SPECIAL_TOKENS

const TOKEN_NAMES = Object.keys(SPECIAL_TOKENS) as SpecialToken[]

const TOKEN_BY_TEXT: ReadonlyMap<string, SpecialToken> = new Map(
  TOKEN_NAMES.flatMap((token) => SPECIAL_TOKENS[token].map((text) => [text, token] as const)),
)

/** Незнакомые скобки в тексте: опечатку в подстановке гость увидел бы как есть. */
export const unknownTokens = (text: string): string[] =>
  (text.match(/\{[^{}]*\}/g) ?? []).filter((found) => !TOKEN_BY_TEXT.has(found.toLowerCase()))

export interface SpecialContext {
  readonly reward: SpecialReward
  readonly period: Pick<SpecialPeriod, 'startsAt' | 'expiresAt'>
  /** Где гость купил. */
  readonly venue: string
  /** Где действует, если не там же. */
  readonly validIn?: string | undefined
  readonly timezone: string
  readonly now: Date
  readonly lang: SpecialLang
}

const tokenValue = (token: SpecialToken, context: SpecialContext): string => {
  const { reward, period, venue, timezone, now, lang } = context

  switch (token) {
    case 'gift':
      return giftWords(reward.gift, lang)
    case 'when':
      return whenWords(period, now, timezone, lang)
    case 'until':
      return dateWords(localTime(period.expiresAt, timezone).day, lang)
    case 'min':
      return specialBaht(reward.use.minCheck ?? 0, lang)
    case 'venue':
      return venue
    case 'where':
      return context.validIn ?? venue
  }
}

/** Подставить значения. Значение в начале строки или после точки — с заглавной буквы. */
export const renderSpecial = (text: string, context: SpecialContext): string =>
  text.replace(/\{[^{}]*\}/g, (found, offset: number) => {
    const token = TOKEN_BY_TEXT.get(found.toLowerCase())

    if (token === undefined) {
      return found
    }

    const value = tokenValue(token, context)
    const before = text.slice(0, offset).trimEnd()
    const sentence =
      before === '' || /[.!?\n…]$/.test(before) || /\n\s*$/.test(text.slice(0, offset))

    return sentence ? capital(value) : value
  })

/** «Купил в Kefir — скидка в ThaiNuki»: второе заведение гость может ещё не знать. */
const CROSS_TEXT: Readonly<Record<SpecialLang, { readonly min: string; readonly any: string }>> = {
  ru: {
    min: 'Спасибо, что были в {заведение}! 🎁\n{когда} у вас {что дарим} в {где действует} на чек от {чек от}.\nПокажите там свою карту на кассе, скидку применят сразу.',
    any: 'Спасибо, что были в {заведение}! 🎁\n{когда} у вас {что дарим} в {где действует}.\nПокажите там свою карту на кассе, скидку применят сразу.',
  },
  en: {
    min: 'Thank you for visiting {venue}! 🎁\n{when}: {gift} at {where} on a bill of {min} or more.\nShow your card at the till there.',
    any: 'Thank you for visiting {venue}! 🎁\n{when}: {gift} at {where}.\nShow your card at the till there.',
  },
  th: {
    min: 'ขอบคุณที่มาที่ {venue}! 🎁\n{when} รับ{gift} ที่ {where} เมื่อมียอดบิลตั้งแต่ {min}\nแสดงบัตรที่แคชเชียร์ที่นั่น',
    any: 'ขอบคุณที่มาที่ {venue}! 🎁\n{when} รับ{gift} ที่ {where}\nแสดงบัตรที่แคชเชียร์ที่นั่น',
  },
}

const ISSUED_TEXT: Readonly<Record<SpecialLang, { readonly min: string; readonly any: string }>> = {
  ru: {
    min: 'Спасибо, что были в {заведение}! 🎁\n{когда} у вас {что дарим} на чек от {чек от}.\nПокажите карту на кассе, кассир применит сам.',
    any: 'Спасибо, что были в {заведение}! 🎁\n{когда} у вас {что дарим}.\nПокажите карту на кассе, кассир применит сам.',
  },
  en: {
    min: 'Thank you for visiting {venue}! 🎁\n{when}: {gift} on a bill of {min} or more.\nShow your card at the till and the cashier will apply it.',
    any: 'Thank you for visiting {venue}! 🎁\n{when}: {gift}.\nShow your card at the till and the cashier will apply it.',
  },
  th: {
    min: 'ขอบคุณที่มาที่ {venue}! 🎁\n{when} รับ{gift} เมื่อมียอดบิลตั้งแต่ {min}\nแสดงบัตรที่แคชเชียร์เพื่อรับสิทธิ์',
    any: 'ขอบคุณที่มาที่ {venue}! 🎁\n{when} รับ{gift}\nแสดงบัตรที่แคชเชียร์เพื่อรับสิทธิ์',
  },
}

const REMINDER_TEXT: Readonly<Record<SpecialLang, string>> = {
  ru: 'Сегодня последний день в {where}: {gift}. Покажите карту на кассе.',
  en: 'Last day today at {where}: {gift}. Show your card at the till.',
  th: 'วันนี้วันสุดท้ายที่ {where}: {gift} แสดงบัตรที่แคชเชียร์ได้เลย',
}

/** Текст по умолчанию: с него владелец начинает править, он же уходит, если поле пустое. */
export const defaultSpecialText = (use: Use, lang: SpecialLang, cross = false): string =>
  (cross ? CROSS_TEXT : ISSUED_TEXT)[lang][(use.minCheck ?? null) === null ? 'any' : 'min']

/** Сообщение сразу после чека — текстом владельца или нашим. */
export const specialIssuedText = (context: SpecialContext): string => {
  const own = context.reward.message?.texts?.[context.lang]?.trim() ?? ''

  return renderSpecial(
    own === ''
      ? defaultSpecialText(context.reward.use, context.lang, context.validIn !== undefined)
      : own,
    context,
  )
}

/** Напоминание в последний день. */
export const specialReminderText = (context: SpecialContext): string =>
  renderSpecial(REMINDER_TEXT[context.lang], context)

/** «На чек от ฿500, до 18 декабря включительно» — строка под названием в кошельке гостя. */
export const specialTerms = (context: SpecialContext): string => {
  const { reward, period, timezone, now, lang } = context
  const min = reward.use.minCheck ?? null
  const amount = min === null ? null : specialBaht(min, lang)
  const hours = reward.use.timeWindow
  const until = dateWords(localTime(period.expiresAt, timezone).day, lang)
  const waiting = period.startsAt.getTime() > now.getTime()
  const dates = waiting
    ? whenWords(period, now, timezone, lang)
    : { ru: `до ${until} включительно`, en: `until ${until}`, th: `ถึง ${until}` }[lang]

  const line = [
    amount === null
      ? null
      : { ru: `на чек от ${amount}`, en: `on a bill of ${amount}+`, th: `ยอดบิลตั้งแต่ ${amount}` }[
          lang
        ],
    dates,
    hours === undefined
      ? null
      : {
          ru: `с ${hours.from} до ${hours.to}`,
          en: `${hours.from}–${hours.to}`,
          th: `${hours.from}–${hours.to} น.`,
        }[lang],
  ]
    .filter((part) => part !== null)
    .join(', ')

  return capital(line)
}

const SHOW: Readonly<Record<SpecialLang, string>> = {
  ru: 'Покажите карту на кассе',
  en: 'Show your card at the till',
  th: 'แสดงบัตรที่แคชเชียร์',
}

const ONE_OF: Readonly<Record<SpecialLang, string>> = {
  ru: 'В одном чеке что-то одно: предложение, промокод или оплата баллами',
  en: 'One per bill: this offer, a promo code or paying with points',
  th: 'ใช้ได้อย่างใดอย่างหนึ่งต่อบิล: ข้อเสนอนี้ โค้ด หรือแต้ม',
}

/**
 * Тексты акции спецпредложения. Название у гостя и кассира — то, что дарим («Скидка ฿150»);
 * как предложение назвал владелец, знает только он (`name`).
 */
export const specialOfferTexts = (name: string, reward: SpecialReward): OfferI18n => ({
  name,
  title: Object.fromEntries(
    SPECIAL_LANGS.map((lang) => [lang, capital(giftWords(reward.gift, lang))]),
  ),
  howTo: Object.fromEntries(SPECIAL_LANGS.map((lang) => [lang, [SHOW[lang], ONE_OF[lang]]])),
})
