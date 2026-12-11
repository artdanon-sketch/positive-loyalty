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
const percent = new Map<Locale, Intl.NumberFormat>()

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

/** 0.5 → «0,5» (ru) или «0.5». Знак процента — в строке перевода. */
export const formatPercent = (value: number, locale: Locale = 'ru'): string =>
  cached(percent, locale, { maximumFractionDigits: 1 }).format(value)

/** ISO-время → дата без времени в формате языка. */
export const formatDate = (iso: string, locale: Locale = 'ru'): string =>
  new Date(iso).toLocaleDateString(INTL[locale])
