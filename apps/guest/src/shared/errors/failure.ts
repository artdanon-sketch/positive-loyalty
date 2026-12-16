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

const detailOf = (error: unknown): string => describe(error).slice(0, 600)

/**
 * Короткий номер, который гость может назвать. СЧИТАЕТСЯ ИЗ САМОЙ ОШИБКИ (FNV-1a), а не
 * случайный: после перезагрузки страницы та же беда узнаётся по номеру, и «обновить»
 * предлагается один раз; у всех гостей с одной поломкой номер один.
 *
 * null — обрыв связи и истёкший вход: ломаться там нечему.
 */
export function failureRef(error: unknown): string | null {
  const failure = failureOf(error)
  if (failure === 'offline' || failure === 'session') {
    return null
  }

  let hash = 0x811c9dc5
  for (const letter of detailOf(error)) {
    hash = Math.imul(hash ^ (letter.codePointAt(0) ?? 0), 0x01000193)
  }

  return Array.from(
    { length: 4 },
    (_, place) => LETTERS[(hash >>> (place * 5)) % LETTERS.length],
  ).join('')
}

const RESEND_MS = 60_000
const RESENDS = 5

/** Уже отправленное или ждущее отправки: одна беда — одна строка в журнале. */
const reported = new Set<string>()

/** Подробности — в журнал сервера. Сервер лежит — ещё несколько попыток, раз в минуту. */
export function reportFailure(error: unknown, crash = false): void {
  const failure = failureOf(error)
  const ref = failureRef(error)
  if (ref === null || failure === 'offline' || failure === 'session' || reported.has(ref)) {
    return
  }
  reported.add(ref)

  const body: ClientErrorInput = {
    ref,
    app: 'guest',
    kind: crash ? 'crash' : failure,
    build: installedBuild(),
    screen: window.location.pathname.slice(0, 120),
    detail: detailOf(error),
  }

  const send = async (left: number): Promise<void> => {
    const sent = await fetch(`${getApiUrl()}/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true,
    }).then(
      (response) => response.status < 500,
      () => false,
    )
    if (!sent && left > 0) {
      window.setTimeout(() => void send(left - 1), RESEND_MS)
    }
  }
  void send(RESENDS)
}
