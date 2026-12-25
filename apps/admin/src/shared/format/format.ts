/**
 * Форматирование вывода. Хранение и расчёты — целые в минорных единицах
 * (CLAUDE.md, железное правило 4); в человеческий вид суммы переводятся
 * только здесь, на самом выходе.
 *
 * Локаль фиксирована на ru-RU намеренно: денежные колонки должны выглядеть
 * одинаково при любом языке интерфейса, иначе таблица «прыгает» при смене
 * языка. Отвяжем от языка вместе с th/zh (docs/04, раздел 3).
 */

const bahtFormat = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** 69000 → «690,00 ฿» */
export function formatBaht(minor: number): string {
  return `${bahtFormat.format(minor / 100)} ฿`
}

const wholeBahtFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 })

/** 122000 → «1 220 ฿», 122050 → «1 220,50 ฿». Для сводок: хвост «,00» там только шумит. */
export function formatMoney(minor: number): string {
  return minor % 100 === 0 ? `${wholeBahtFormat.format(minor / 100)} ฿` : formatBaht(minor)
}

const percentFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })

/** 12.5 → «12,5» — процент с одной десятой, той же локалью, что деньги. */
export function formatPercent(value: number): string {
  return percentFormat.format(value)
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

const dateTimeFormat = new Intl.DateTimeFormat('ru-RU', {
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
  return Number.isNaN(date.getTime()) ? '—' : dateTimeFormat.format(date)
}

const dateFormat = new Intl.DateTimeFormat('ru-RU', {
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
  return Number.isNaN(date.getTime()) ? '—' : dateFormat.format(date)
}

/** День рождения: «14.02.1990», без года — «14.02»; не указан — null, подпись решает экран. */
export function formatBirthday(birthday: {
  day: number
  month: number
  year: number | null
}): string {
  const two = (value: number): string => String(value).padStart(2, '0')
  return [two(birthday.day), two(birthday.month), birthday.year].filter(Boolean).join('.')
}

const pointsFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

/** Баллы: 54800 → «548», 3150 → «31,5». Один балл — один бат, но это не деньги: без «฿». */
export function formatPoints(minor: number): string {
  return pointsFormat.format(minor / 100)
}

/** Баллы со знаком: «+181,3», «−50». Без «฿»: значок стоит только у денег. */
export function formatSignedPoints(minor: number): string {
  return `${minor > 0 ? '+' : minor < 0 ? '−' : ''}${formatPoints(Math.abs(minor))}`
}

const timeFormat = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' })

/** Время на часах устройства: «21:40». */
export function formatTime(at: number): string {
  return timeFormat.format(new Date(at))
}

const dayMonthFormat = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit' })

/** Сегодняшнее — часами, прошлое — датой: «14:51», «24.12». */
export function formatWhen(iso: string, now = new Date()): string {
  const date = new Date(iso)

  return date.toDateString() === now.toDateString()
    ? timeFormat.format(date)
    : dayMonthFormat.format(date)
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

  return date.getFullYear() === now.getFullYear() ? dayMonthFormat.format(date) : formatDate(iso)
}
