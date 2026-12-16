import type { ClientErrorInput } from '@positive/contracts'

import { ApiError, ContractError, NetworkError } from '../api/api-client'
import { getApiUrl } from '../config/api-url'
import { installedBuild } from '../update/app-update'

/** Что случилось — словами гостя, а не кода. */
export type Failure = 'offline' | 'server' | 'session' | 'stale' | 'other'

/** 401 на самом входе — «код не подошёл», а не «вход истёк». */
export const isSignIn = (error: ApiError): boolean =>
  error.path?.includes(' /auth/') === true && !error.path.endsWith('/refresh')

export function failureOf(error: unknown): Failure {
  if (error instanceof NetworkError) {
    return 'offline'
  }
  if (error instanceof ContractError) {
    return 'stale'
  }
  if (error instanceof ApiError) {
    return error.status === 401 && !isSignIn(error)
      ? 'session'
      : error.status >= 500
        ? 'server'
        : 'other'
  }
  return 'other'
}

const describe = (error: unknown): string =>
  error instanceof ApiError
    ? `${error.path ?? ''} ${String(error.status)} ${error.code}`
    : error instanceof Error
      ? `${error.name}: ${error.message}`
      : String(error)

/** Без 0/O и 1/I: номер диктуют вслух. */
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

/** Одна и та же беда — один номер и одна строка в журнале, сколько бы раз ни повторяли. */
const refs = new Map<string, string>()

/**
 * Короткий номер ошибки, который гость может назвать; сама ошибка уходит в журнал сервера.
 * Обрыв связи и истёкший вход не пишем: ломаться там нечему.
 */
export function failureRef(error: unknown, crash = false): string | null {
  const failure = failureOf(error)
  if (failure === 'offline' || failure === 'session') {
    return null
  }

  const detail = describe(error).slice(0, 600)
  const known = refs.get(detail)
  if (known !== undefined) {
    return known
  }

  const ref = Array.from(
    { length: 4 },
    () => LETTERS[Math.floor(Math.random() * LETTERS.length)],
  ).join('')
  refs.set(detail, ref)

  const body: ClientErrorInput = {
    ref,
    app: 'guest',
    kind: crash ? 'crash' : failure,
    build: installedBuild(),
    screen: window.location.pathname.slice(0, 120),
    detail,
  }
  // Журнал недоступен — гостю от этого ни хуже, ни лучше.
  void fetch(`${getApiUrl()}/client-errors`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    keepalive: true,
  }).catch(() => undefined)

  return ref
}
