import type { Locale } from '../i18n/dictionaries'

/**
 * Деньги, проценты и даты на экране гостя — в формате его языка (круг 3, Б1).
 *
 * Хранение и расчёты — целые в сатангах (CLAUDE.md, железное правило 4); в баты
 * сумма превращается только здесь, на выводе.
 *
 * Раньше формат был русским у всех: таец и турист читали «112,50 ฿», где запятая —
 * десятичная, а у них запятая разделяет тысячи. Теперь: «112,50 ฿» по-русски,
 * «฿112.50» по-английски и по-тайски — знак впереди, как на ценниках Таиланда.
 *
 * Тайская дата — буддийского календаря (2569), как её пишут в тайских приложениях
 * и банках; английская — день впереди (en-GB), как привычно и в Таиланде.
 */

const INTL: Readonly<Record<Locale, string>> = { ru: 'ru-RU', en: 'en-GB', th: 'th-TH' }

const money = new Map<Locale, Intl.NumberFormat>()
const moneyWhole = new Map<Locale, Intl.NumberFormat>()
const points = new Map<Locale, Intl.NumberFormat>()
const percent = new Map<Locale, Intl.NumberFormat>()
const plurals = new Map<Locale, Intl.PluralRules>()

const cached = (
  cache: Map<Locale, Intl.NumberFormat>,
  locale: Locale,
  options: Intl.NumberFormatOptions,
): Intl.NumberFormat => {
  let format = cache.get(locale)
  if (format === undefined) {
    format = new Intl.NumberFormat(INTL[locale], options)
    cache.set(locale, format)
  }
  return format
}

/** 12 000 сатангов → «120,00 ฿» (ru) или «฿120.00» (en, th). */
export const formatBaht = (minor: number, locale: Locale = 'ru'): string => {
  const value = cached(money, locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(minor / 100)

  return locale === 'ru' ? `${value} ฿` : `฿${value}`
}

/**
 * То же без нулевых копеек: «604 ฿», но «301,75 ฿». Для крупных цифр карты.
 * Целые — своим кэшем, дробные — как `formatBaht`: один форматтер на язык
 * превращал бы все следующие целые суммы в «203,00 ฿» (ревью вида A+C).
 */
export const formatBahtShort = (minor: number, locale: Locale = 'ru'): string => {
  if (minor % 100 !== 0) {
    return formatBaht(minor, locale)
  }
  const value = cached(moneyWhole, locale, { maximumFractionDigits: 0 }).format(minor / 100)
  return locale === 'ru' ? `${value} ฿` : `฿${value}`
}

/**
 * Баллы числом, без знака валюты (вид A+C, 12.12.2026: «баллы — баллами, а не ฿»).
 *
 * Балл равен бату скидки, хранится в минорных единицах, как деньги: 60 400 → «604»,
 * 30 175 → «301,75». Дробь бывает — кешбэк в процентах.
 */
export const formatPoints = (minor: number, locale: Locale = 'ru'): string =>
  cached(points, locale, { maximumFractionDigits: 2 }).format(minor / 100)

type PointsForm = 'one' | 'few' | 'many' | 'other'

/**
 * Форма слова «балл» для числа по правилам языка: 1 балл, 2 балла, 5 баллов,
 * 301,75 балла. В наших трёх языках других форм нет; на всякий случай — other.
 */
export const pointsPlural = (minor: number, locale: Locale = 'ru'): PointsForm =>
  plural(minor / 100, locale)

export const plural = (value: number, locale: Locale): PointsForm => {
  let rules = plurals.get(locale)
  if (rules === undefined) {
    rules = new Intl.PluralRules(INTL[locale])
    plurals.set(locale, rules)
  }
  const form = rules.select(value)
  return form === 'one' || form === 'few' || form === 'many' ? form : 'other'
}

/** 0.5 → «0,5» (ru) или «0.5». Знак процента — в строке перевода. */
export const formatPercent = (value: number, locale: Locale = 'ru'): string =>
  cached(percent, locale, { maximumFractionDigits: 1 }).format(value)

/** Рейтинг: 5 → «5,0», 4.9 → «4,9». */
export const formatDecimal = (value: number, locale: Locale): string =>
  value.toLocaleString(INTL[locale], { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** ISO-время → дата без времени в формате языка. */
export const formatDate = (iso: string, locale: Locale = 'ru'): string =>
  new Date(iso).toLocaleDateString(INTL[locale])

/**
 * Дата и время заказа — всегда по времени Пхукета: заведение готовит по своим часам,
 * а гость может смотреть из другого пояса.
 */
export const formatDateTime = (iso: string, locale: Locale = 'ru'): string =>
  new Date(iso).toLocaleString(INTL[locale], {
    timeZone: 'Asia/Bangkok',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
