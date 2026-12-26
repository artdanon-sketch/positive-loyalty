import { getApiUrl } from '../config/api-url'
import { serverText } from '../i18n/server-text'

/**
 * Ошибка API в форме единого конверта docs/02, раздел 0:
 * `{ error: { code, message } }`. Код — машиночитаемый, по нему ветвится
 * обработка; message показывается человеку как есть: он написан сервером для
 * экрана, а не для лога. Написан по-русски — на другой язык его переводит `serverText`.
 */
export class ApiError extends Error {
  readonly code: string
  readonly status: number
  /** `error.details` конверта — то, что сервер приложил к отказу (поля, пропуск на привязку). */
  readonly details: Readonly<Record<string, unknown>>

  /**
   * Слова сервера до перевода. Их кладут туда, откуда прочтёт другой человек: причина
   * застрявшего чека уходит владельцу, а его язык может быть не языком кассира.
   */
  readonly original: string

  constructor(
    status: number,
    code: string,
    message: string,
    details: Readonly<Record<string, unknown>> = {},
    original: string = message,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
    this.original = original
  }
}

interface ErrorEnvelope {
  readonly error?: {
    readonly code?: unknown
    readonly message?: unknown
    readonly details?: unknown
  }
}

const readEnvelope = (payload: unknown, status: number): ApiError => {
  const envelope = (payload ?? {}) as ErrorEnvelope
  const code = typeof envelope.error?.code === 'string' ? envelope.error.code : 'UNKNOWN'
  const message =
    typeof envelope.error?.message === 'string'
      ? envelope.error.message
      : 'Сервер ответил ошибкой без описания'

  const details =
    typeof envelope.error?.details === 'object' && envelope.error.details !== null
      ? (envelope.error.details as Record<string, unknown>)
      : {}

  return new ApiError(status, code, serverText(message, code, status), details, message)
}

/**
 * Запрос к API. Бросает `ApiError` на любом не-2xx; сетевые сбои пролетают
 * как есть (`TypeError: fetch failed`) — TanStack Query их ретраит сам.
 */
export async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${getApiUrl()}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(init.headers ?? {}),
    },
  })

  // Тело читаем и на ошибке тоже: там конверт с кодом и человеческим текстом.
  const payload: unknown = response.status === 204 ? undefined : await response.json()

  if (!response.ok) {
    throw readEnvelope(payload, response.status)
  }

  return payload as T
}
