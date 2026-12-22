import { parseResponse } from '@positive/contracts'
import { ZodError, type ZodType } from 'zod'

import { getApiUrl } from '../config/api-url'

/**
 * Ошибка ответа API в форме единого конверта docs/02, раздел 0:
 * `{ error: { code, message } }`.
 *
 * `code` машиночитаемый — по нему ветвится экран. `message` написан сервером для
 * человека, но по-русски; показывать или нет, решает `shared/errors/error-text.ts`.
 */
export class ApiError extends Error {
  readonly code: string

  constructor(
    readonly status: number,
    code: string,
    message: string,
    /** Какой запрос — для журнала. */
    readonly path?: string,
    /** Уточнение отказа, если сервер его дал (`CARDS_CANNOT_MERGE` — почему). */
    readonly reason?: string,
  ) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

/** До сервера не дошли: сети нет или это Wi-Fi со страницей входа вместо интернета. */
export class NetworkError extends Error {
  constructor(readonly path: string) {
    super(`Нет связи: ${path}`)
    this.name = 'NetworkError'
  }
}

/** Ответ не такой, какой ждёт эта сборка. Почти всегда — сборка старее сервера. */
export class ContractError extends Error {
  constructor(
    readonly path: string,
    /** Только места и вид расхождения, без значений: уходит в журнал. */
    readonly mismatch: string,
  ) {
    super(`Ответ не разобран: ${path} — ${mismatch}`)
    this.name = 'ContractError'
  }
}

interface ErrorEnvelope {
  readonly error?: {
    readonly code?: unknown
    readonly message?: unknown
    readonly reason?: unknown
  }
}

const toApiError = (payload: unknown, status: number, path: string): ApiError => {
  const envelope = (payload ?? {}) as ErrorEnvelope
  const code = typeof envelope.error?.code === 'string' ? envelope.error.code : 'UNKNOWN'
  const message =
    typeof envelope.error?.message === 'string'
      ? envelope.error.message
      : `Запрос ${path} вернул ${status}`

  const reason = typeof envelope.error?.reason === 'string' ? envelope.error.reason : undefined

  return new ApiError(status, code, message, path, reason)
}

/**
 * Терпимый разбор (`parseResponse`): незнакомое поле — не ошибка. Не хватает поля или тип
 * другой — `ContractError` с местом расхождения, но без значений: он уходит в журнал.
 */
export function parseAnswer<T>(schema: ZodType<T>, payload: unknown, path: string): T {
  try {
    return parseResponse(schema, payload)
  } catch (error) {
    if (!(error instanceof ZodError)) {
      throw error
    }
    throw new ContractError(
      path,
      error.issues
        .filter((issue) => issue.code !== 'unrecognized_keys')
        .map((issue) => `${issue.path.join('.')}: ${issue.code}`)
        .join('; '),
    )
  }
}

/**
 * API старше фронта (выложили не по порядку или откатили) не знает нового поля
 * или параметра и отбивает строгой схемой. Тогда клиент повторяет по-старому.
 * Один предикат на все такие места — чтобы убирать их потом по поиску имени.
 */
export const isStaleApiRejection = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 400 && error.code === 'VALIDATION_FAILED'

export interface RequestOptions {
  readonly method?: 'GET' | 'POST' | 'PUT'
  readonly body?: unknown
  readonly token?: string | undefined
  readonly signal?: AbortSignal | undefined
}

/**
 * Тонкий клиент: маршрут, заголовки, разбор ответа схемой. Бизнес-логики здесь
 * нет и не будет — она живёт в хуках экранов.
 *
 * Ответ разбирается контрактной схемой, а не приводится через `as`: сервер и
 * приложение собираются из одних и тех же схем, и расхождение должно падать
 * здесь и сразу, а не превращаться в `undefined` посреди разметки. Незнакомые поля —
 * не расхождение: сервер новее экранов на телефоне (`parseResponse`).
 */
export async function apiRequest<T>(
  path: string,
  schema: ZodType<T>,
  options: RequestOptions = {},
): Promise<T> {
  const { method = 'GET', body, token, signal } = options

  // Номера и коды в параметрах журналу не нужны.
  const where = `${method} ${path.split('?')[0] ?? path}`
  const response = await fetch(`${getApiUrl()}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(signal ? { signal } : {}),
  }).catch(() => {
    throw new NetworkError(where)
  })

  // Тело читаем и на ошибке: там конверт с кодом и человеческим текстом.
  // Не JSON при ошибке — ответил не наш сервер, а прокси перед ним; при успехе — страница
  // входа в гостиничный Wi-Fi.
  const payload: unknown =
    response.status === 204
      ? undefined
      : await response.json().catch(() => {
          if (response.ok) {
            throw new NetworkError(where)
          }
          return undefined
        })

  if (!response.ok) {
    throw toApiError(payload, response.status, where)
  }

  return parseAnswer(schema, payload, where)
}

/** Короткая форма для чтения. */
export async function apiGet<T>(
  path: string,
  schema: ZodType<T>,
  options: Omit<RequestOptions, 'method' | 'body'> = {},
): Promise<T> {
  return apiRequest(path, schema, { ...options, method: 'GET' })
}
