/**
 * Подписи дней на графиках по дням: «Обзор» и «Отчёты».
 */
import { dateDot } from './format'

/**
 * Через сколько столбцов подписывать дату.
 *
 * Семь дней подписываются все, тридцать — каждый третий, девяносто — каждый
 * десятый.
 */
export const tickStep = (length: number): number => (length <= 10 ? 1 : length <= 31 ? 3 : 10)

/** Класс подписи: на телефоне десять дат не помещаются, и каждая вторая прячется. */
export const tickClass = (index: number, length: number): string =>
  length > 10 && (index / tickStep(length)) % 2 === 1
    ? 'bars__tick bars__tick--extra'
    : 'bars__tick'

/** `2026-08-27` → `27.08`. Год в подписи столбца не нужен: период короче года. */
export function formatDay(iso: string): string {
  const [, month, day] = iso.split('-')
  return `${day ?? ''}${dateDot()}${month ?? ''}`
}

/** `2026-12-25` → «Пт». Дата календарная, без пояса: полдень UTC не съедет на соседний день. */
export function weekday(iso: string, locale: string): string {
  // Тайское short новые браузеры пишут целиком («อาทิตย์») и под столбик не влезает; narrow — «อา», «พฤ».
  const width = locale.startsWith('th') ? 'narrow' : 'short'
  const name = new Intl.DateTimeFormat(locale, { weekday: width, timeZone: 'UTC' }).format(
    new Date(`${iso}T12:00:00Z`),
  )

  return name.charAt(0).toUpperCase() + name.slice(1)
}
