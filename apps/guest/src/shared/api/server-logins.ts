import { HealthResponse } from '@positive/contracts'
import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'

import { getApiUrl } from '../config/api-url'

/**
 * Какие способы входа настроены НА СЕРВЕРЕ.
 *
 * ЗАЧЕМ СПРАШИВАТЬ, А НЕ ЗАШИВАТЬ ПРИ СБОРКЕ. Кнопка входа бесполезна без
 * серверной половины: сервер, у которого нет ключа, отвергнет любую попытку.
 * Значит решать, показывать кнопку или нет, должен сервер — он единственный
 * знает правду.
 *
 * Так уже обожглись: у Google признак включённости живёт в переменной сборки,
 * и стоило один раз забыть её в сборке приложения, как кнопка исчезла молча,
 * без единой ошибки. Здесь такого не будет — источник один.
 *
 * Ответ спрашивается один раз за запуск приложения: настройки сервера не
 * меняются, пока его не перезапустят. НЕУДАЧУ НЕ ЗАПОМИНАЕМ: страница, открытая
 * в момент обрыва связи, иначе осталась бы без единой кнопки входа навсегда.
 */

/** Признак берётся строго по имени: неизвестный ключ — это «выключено». */
const known = (logins: Record<string, boolean>, name: string): boolean => logins[name] === true

export interface ServerLogins {
  readonly google: boolean
  readonly telegram: boolean
  readonly phone: boolean
}

/** Дольше не ждём: «нет связи» с кнопкой «ещё раз» полезнее пустого экрана. */
const TIMEOUT_MS = 5_000

/**
 * `/health` живёт вне версии API — по адресу сервера, а не по `/v1`.
 * Поэтому от настроенного адреса отрезается хвост версии.
 */
const healthUrl = (): string => `${getApiUrl().replace(/\/v\d+$/, '')}/health`

const fetchServerLogins = async (): Promise<ServerLogins> => {
  const abort = new AbortController()
  const timer = setTimeout(() => {
    abort.abort()
  }, TIMEOUT_MS)

  try {
    const response = await fetch(healthUrl(), {
      headers: { Accept: 'application/json' },
      signal: abort.signal,
    })

    if (!response.ok) {
      throw new Error(`health: ${String(response.status)}`)
    }

    const { logins } = HealthResponse.parse(await response.json())

    return {
      google: known(logins, 'google'),
      telegram: known(logins, 'telegram'),
      phone: known(logins, 'phone'),
    }
  } finally {
    clearTimeout(timer)
  }
}

export const useServerLogins = (): UseQueryResult<ServerLogins, Error> =>
  useQuery({
    queryKey: ['server-logins'],
    queryFn: fetchServerLogins,
    retry: false,
    staleTime: Infinity,
    // Без сети TanStack Query запрос придержал бы: ни ответа, ни ошибки.
    networkMode: 'always',
    refetchOnReconnect: true,
  })
