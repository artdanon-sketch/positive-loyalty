/**
 * Форматирование вывода. Хранение и расчёты — целые в минорных единицах
 * (CLAUDE.md, железное правило 4); в человеческий вид суммы переводятся
 * только здесь, на самом выходе.
 *
 * Вид — по языку экрана, теми же правилами, что в приложении гостя
 * (apps/guest/src/shared/format/baht.ts): «1 220,50 ฿» по-русски, «฿1,220.50»
 * по-английски и по-тайски. Запятая у тайца делит тысячи, и русское «112,50»
 * кассир прочёл бы как сто двенадцать тысяч. Тайский год — буддийский (2569).
 */
import { activeLocale } from '../i18n'
import type { Locale } from '../i18n'

const INTL: Readonly<Record<Locale, string>> = { ru: 'ru-RU', en: 'en-GB', th: 'th-TH' }

/** Полный тег языка экрана для `Intl`: en — en-GB, день впереди месяца. */
export const intlTag = (locale: Locale = activeLocale()): string => INTL[locale]

/** Форматтер на каждый язык создаётся один раз: в таблицах их зовут сотнями. */
const perLocale = <T>(create: (tag: string) => T): (() => T) => {
  const made = new Map<string, T>()

  return () => {
    const tag = intlTag()
    const format = made.get(tag) ?? create(tag)
    made.set(tag, format)
    return format
  }
}

const numbers = (options: Intl.NumberFormatOptions): (() => Intl.NumberFormat) =>
  perLocale((tag) => new Intl.NumberFormat(tag, options))

const dates = (options: Intl.DateTimeFormatOptions): (() => Intl.DateTimeFormat) =>
  perLocale((tag) => new Intl.DateTimeFormat(tag, options))

/** Знак валюты: по-русски после числа, у остальных впереди, как на ценниках Таиланда. */
const withBaht = (value: string): string => (activeLocale() === 'ru' ? `${value} ฿` : `฿${value}`)

const bahtFormat = numbers({
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** 69000 → «690,00 ฿» */
export function formatBaht(minor: number): string {
  return withBaht(bahtFormat().format(minor / 100))
}

const wholeBahtFormat = numbers({ maximumFractionDigits: 0 })

/** 122000 → «1 220 ฿», 122050 → «1 220,50 ฿». Для сводок: хвост «,00» там только шумит. */
export function formatMoney(minor: number): string {
  return minor % 100 === 0 ? withBaht(wholeBahtFormat().format(minor / 100)) : formatBaht(minor)
}

const ratingFormat = numbers({ minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** Оценка всегда с десятой: 5 → «5,0», 4.86 → «4,9». */
export const formatRating = (value: number): string => ratingFormat().format(value)

const percentFormat = numbers({ maximumFractionDigits: 1 })

/** 12.5 → «12,5» — процент с одной десятой, той же локалью, что деньги. */
export function formatPercent(value: number): string {
  return percentFormat().format(value)
}

/** Знаковая сумма для журнала: +34,50 ฿ / −22,75 ฿. Минус типографский. */
export function formatSignedBaht(minor: number): string {
  if (minor > 0) {
    return `+${formatBaht(minor)}`
  }
  if (minor < 0) {
    return `−${formatBaht(-minor)}`
  }
  return formatBaht(0)
}

const dateTimeFormat = dates({
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

/** ISO-строка → «26.08, 14:31». Битую дату показываем прочерком, не падаем. */
export function formatDateTime(iso: string | null): string {
  if (iso === null) {
    return '—'
  }

  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '—' : dateTimeFormat().format(date)
}

const dateFormat = dates({
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})

/** ISO-строка → «26.08.2026». Для сроков и дат, где час ничего не добавляет. */
export function formatDate(iso: string | null): string {
  if (iso === null) {
    return '—'
  }

  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '—' : dateFormat().format(date)
}

/** Тайцы пишут год буддийского календаря — так же его даёт `Intl` для th-TH. */
const calendarYear = (year: number): number => (activeLocale() === 'th' ? year + 543 : year)

/** Разделитель цифровой даты: «14.02» по-русски, «14/02» у остальных. */
export const dateDot = (): string => (activeLocale() === 'ru' ? '.' : '/')

/** `2026-09-15` → «15.09.2026». День заведения, без часового пояса: Date сдвинул бы сутки. */
export function formatCalendarDay(day: string): string {
  const [year = '', month = '', date = ''] = day.split('-')
  return [date, month, year === '' ? '' : calendarYear(Number(year))]
    .filter(Boolean)
    .join(dateDot())
}

/** День рождения: «14.02.1990», без года — «14.02»; не указан — null, подпись решает экран. */
export function formatBirthday(birthday: {
  day: number
  month: number
  year: number | null
}): string {
  const two = (value: number): string => String(value).padStart(2, '0')
  return [
    two(birthday.day),
    two(birthday.month),
    birthday.year === null ? '' : calendarYear(birthday.year),
  ]
    .filter(Boolean)
    .join(dateDot())
}

const pointsFormat = numbers({ maximumFractionDigits: 2 })

/** Баллы: 54800 → «548», 3150 → «31,5». Один балл — один бат, но это не деньги: без «฿». */
export function formatPoints(minor: number): string {
  return pointsFormat().format(minor / 100)
}

/** Баллы со знаком: «+181,3», «−50». Без «฿»: значок стоит только у денег. */
export function formatSignedPoints(minor: number): string {
  return `${minor > 0 ? '+' : minor < 0 ? '−' : ''}${formatPoints(Math.abs(minor))}`
}

const timeFormat = dates({ hour: '2-digit', minute: '2-digit' })

/** Время на часах устройства: «21:40». */
export function formatTime(at: number): string {
  return timeFormat().format(new Date(at))
}

const dayMonthFormat = dates({ day: '2-digit', month: '2-digit' })

/** Сегодняшнее — часами, прошлое — датой: «14:51», «24.12». */
export function formatWhen(iso: string, now = new Date()): string {
  const date = new Date(iso)

  return date.toDateString() === now.toDateString()
    ? timeFormat().format(date)
    : dayMonthFormat().format(date)
}

/** Сколько полуночей назад: 0 — сегодня, 1 — вчера. По часам устройства. */
export function daysAgo(iso: string, now = new Date()): number {
  const midnight = (date: Date): number =>
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())

  return (midnight(now) - midnight(new Date(iso))) / 86_400_000
}

/** «24.12» в этом году, «24.12.2025» в прошлом — для узких строк списка. */
export function formatShortDate(iso: string, now = new Date()): string {
  const date = new Date(iso)

  return date.getFullYear() === now.getFullYear() ? dayMonthFormat().format(date) : formatDate(iso)
}
