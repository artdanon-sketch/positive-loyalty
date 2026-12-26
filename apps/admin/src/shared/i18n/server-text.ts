import { fill } from '../format/fill'
import { activeLocale } from './index'
import texts from './locales/server-texts.json'

/**
 * Слова сервера на языке экрана.
 *
 * API пишет отказы и причины «почему акция не применилась» по-русски — так их и показывает
 * русский экран. Для остальных языков ищем перевод самого текста, а не нашлось — его кода:
 * под `NOT_FOUND` и `VALIDATION_FAILED` у сервера десятки разных фраз. Ключ с `{…}` —
 * шаблон: число из русской фразы переезжает в перевод.
 *
 * Новой фразы сервера здесь может не быть. Тогда кассир прочтёт общий ответ с кодом,
 * а не русский текст.
 */

type Text = (typeof texts)['OTHER']

const byKey: Readonly<Record<string, Text | undefined>> = texts

const templates = Object.keys(texts)
  .filter((key) => key.includes('{'))
  .map((key) => ({
    text: byKey[key],
    pattern: new RegExp(
      `^${key
        .replace(/[.*+?^$()|[\]\\]/g, '\\$&')
        .replace(/\{(\w+)\}/g, (_match, name: string) => `(?<${name}>.+?)`)}$`,
    ),
  }))

const byStatus = (status: number | undefined): Text | undefined =>
  status === undefined
    ? undefined
    : status >= 500
      ? texts.INTERNAL_ERROR
      : status === 401
        ? texts.UNAUTHORIZED
        : status === 403
          ? texts.FORBIDDEN
          : status === 404
            ? texts.NOT_FOUND
            : undefined

/** Перевод самой фразы: точное совпадение, затем шаблоны. */
const translated = (message: string, locale: keyof Text): string | undefined => {
  const exact = byKey[message]
  if (exact !== undefined) {
    return exact[locale]
  }

  for (const { text, pattern } of templates) {
    const match = pattern.exec(message)
    if (match !== null && text !== undefined) {
      return fill(text[locale], match.groups ?? {})
    }
  }

  return undefined
}

/** Причина, сохранённая без кода. Не нашёлся перевод — исходные слова: они точнее общего ответа. */
export function storedReason(message: string): string {
  const locale = activeLocale()
  return locale === 'ru' ? message : (translated(message, locale) ?? message)
}

export function serverText(message: string, code: string, status?: number): string {
  const locale = activeLocale()

  if (locale === 'ru') {
    return message
  }

  return (
    translated(message, locale) ??
    fill((byKey[code] ?? byStatus(status) ?? texts.OTHER)[locale], { code })
  )
}
