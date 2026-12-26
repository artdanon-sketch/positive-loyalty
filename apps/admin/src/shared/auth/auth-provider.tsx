import { isSameLogin, type AuthTokens, type OwnerCodeRedeemed } from '@positive/contracts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'

import { ApiError, requestJson } from '../api/http'
import { getApiUrl } from '../config/api-url'
import { setNetworkView } from '../network/use-network'
import { AuthContext } from './auth-context'
import type { AuthContextValue, AuthStatus, Session } from './auth-context'

/**
 * Провайдер сессии бэк-офиса.
 *
 * Access-токен живёт ТОЛЬКО в памяти: в localStorage его не кладём, чтобы
 * XSS-инъекция не унесла рабочий токен одним чтением ключа. Refresh хранится
 * в localStorage — осознанный размен: без него каждый F5 разлогинивает,
 * а httpOnly-куки потребовали бы переделки API на куки-сессии. Красть refresh
 * менее полезно: он одноразовый, а ротация с обнаружением повтора гасит всю
 * цепочку при первом же использовании украденного звена (docs/05, раздел 2).
 */

const REFRESH_STORAGE_KEY = 'positive.admin.refresh'

/** Как часто повторять, пока связи нет. */
const RETRY_MS = 5_000
/** Дольше ответа не ждём: повтор того же токена сервер прощает минуту (`common/session/replay`). */
const REFRESH_TIMEOUT_MS = 15_000

const readStoredRefresh = (): string | null => {
  try {
    return window.localStorage.getItem(REFRESH_STORAGE_KEY)
  } catch {
    return null
  }
}

const writeStoredRefresh = (token: string | null): void => {
  try {
    if (token === null) {
      window.localStorage.removeItem(REFRESH_STORAGE_KEY)
    } else {
      window.localStorage.setItem(REFRESH_STORAGE_KEY, token)
    }
  } catch {
    // Приватный режим: сессия проживёт до перезагрузки страницы, и это честно.
  }
}

/**
 * Смена refresh — под замком на все вкладки: хранилище у них общее, а токен одноразовый.
 * Вторая ждёт и читает уже новый. Страницу закрыли — браузер снимает замок сам.
 * Без `navigator.locks` (тесты, старые браузеры) — без замка: одновременный повтор
 * сервер поймёт.
 */
const withRefreshLock = async <T,>(work: () => Promise<T>): Promise<T> => {
  if (!('locks' in navigator)) {
    return work()
  }
  let result: T | undefined
  await navigator.locks.request(REFRESH_STORAGE_KEY, async () => {
    result = await work()
  })
  return result as T
}

const requestTokens = async (refreshToken: string): Promise<AuthTokens> => {
  const abort = new AbortController()
  const timer = window.setTimeout(() => {
    abort.abort()
  }, REFRESH_TIMEOUT_MS)
  try {
    return await requestJson<AuthTokens>('/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
      signal: abort.signal,
    })
  } finally {
    window.clearTimeout(timer)
  }
}

/**
 * Вход стираем, только когда его отверг сервер. Обрыв, перезапуск API или страница входа в
 * гостиничный Wi-Fi — не повод просить пароль: refresh ещё годен.
 */
const isRejected = (cause: unknown): boolean =>
  cause instanceof ApiError && [400, 401, 403].includes(cause.status)

/**
 * Открыть бэк-офис заново в заведении из `tokens` — на экране `path`.
 *
 * Перезагрузка, а не подмена сессии на месте: в памяти лежат кэш запросов, открытые
 * формы и начатые мутации прежнего заведения, и каждую пришлось бы вычищать руками.
 * Возвращённое обещание не завершается намеренно — ждущий его код уже не нужен.
 */
const reopenIn = (tokens: AuthTokens, path = '/'): Promise<never> => {
  writeStoredRefresh(tokens.refreshToken)
  window.location.replace(path)
  return new Promise<never>(() => undefined)
}

export function AuthProvider({ children }: { children: ReactNode }): ReactElement {
  const [status, setStatus] = useState<AuthStatus>('restoring')
  const [session, setSession] = useState<Session | null>(null)

  // Зеркало состояния для authFetch: его дёргают queryFn, и замыкание на
  // устаревший токен — источник «работает, пока не мигнёт». Пишется ТОЛЬКО
  // в обработчиках ниже, не в рендере: доступ к ref во время рендера запрещён.
  const sessionRef = useRef<Session | null>(null)

  /**
   * ОДИН рефреш на всех. Два параллельных 401 без этого устроили бы гонку:
   * первый запрос ротирует токен, второй приходит со СТАРЫМ — сервер видит
   * повторное использование отозванного звена, расценивает как кражу и гасит
   * всю цепочку. Мы бы разлогинивали пользователя собственной параллельностью.
   */
  const refreshInFlight = useRef<Promise<Session> | null>(null)

  const applyTokens = useCallback((tokens: AuthTokens): Session => {
    const next: Session = { accessToken: tokens.accessToken, subject: tokens.subject }
    writeStoredRefresh(tokens.refreshToken)
    sessionRef.current = next
    setSession(next)
    setStatus('ready')
    return next
  }, [])

  const dropSession = useCallback(() => {
    writeStoredRefresh(null)
    sessionRef.current = null
    setSession(null)
  }, [])

  /**
   * Обновить сессию или бросить причину. Сервер отверг — вход стёрт; связи нет — остаётся:
   * следующая попытка его использует.
   */
  const refreshSession = useCallback((): Promise<Session> => {
    const running = refreshInFlight.current
    if (running !== null) {
      return running
    }

    const attempt = withRefreshLock(async (): Promise<Session> => {
      // Читаем под замком: соседняя вкладка могла уже сменить токен.
      let stored = readStoredRefresh()
      while (stored !== null) {
        const tokens = await requestTokens(stored)
        const now = readStoredRefresh()
        // Без замка соседняя вкладка могла записать звено того же входа. Наш ответ пришёл
        // позже — живое звено у нас, а её уже заменено: предъявить его значило бы «украсть».
        if (now !== null && (now === stored || isSameLogin(now, tokens.refreshToken))) {
          const before = sessionRef.current
          if (before !== null && before.subject.tenantId !== tokens.subject.tenantId) {
            // В соседней вкладке владелец перешёл в другое заведение: refresh один на
            // браузер. Повторить здесь начатый запрос значило бы записать его ЧУЖОМУ
            // заведению — поэтому не отвечаем вовсе и открываем вкладку заново.
            return reopenIn(tokens)
          }
          return applyTokens(tokens)
        }
        // Пока ждали ответа, здесь или в соседней вкладке вышли или вошли заново:
        // тот вход главнее, и наш ответ поверх него класть нельзя.
        stored = now
      }
      throw new ApiError(401, 'UNAUTHORIZED', 'Сессия не установлена')
    })
      .catch((cause: unknown) => {
        if (isRejected(cause)) {
          dropSession()
        }
        throw cause
      })
      .finally(() => {
        refreshInFlight.current = null
      })

    refreshInFlight.current = attempt
    return attempt
  }, [applyTokens, dropSession])

  // Восстановление после перезагрузки: пока идёт — заставка, а не мигание
  // экраном входа перед человеком с живой сессией.
  const restore = useCallback((): void => {
    void refreshSession().then(
      () => {
        setStatus('ready')
      },
      (cause: unknown) => {
        setStatus(isRejected(cause) ? 'ready' : 'offline')
      },
    )
  }, [refreshSession])

  useEffect(restore, [restore])

  // Связи нет — пробуем сами: планшет на стойке некому нажимать «Повторить».
  useEffect(() => {
    if (status !== 'offline') {
      return
    }
    const timer = window.setInterval(restore, RETRY_MS)
    window.addEventListener('online', restore)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('online', restore)
    }
  }, [restore, status])

  const login = useCallback(
    async (deviceId: string, pin: string): Promise<void> => {
      const tokens = await requestJson<AuthTokens>('/auth/staff/pin', {
        method: 'POST',
        body: JSON.stringify({ deviceId, pin }),
      })
      applyTokens(tokens)
    },
    [applyTokens],
  )

  const loginByTablet = useCallback(
    async (tabletKey: string, staffId: string, pin: string): Promise<void> => {
      const tokens = await requestJson<AuthTokens>('/auth/tablet/login', {
        method: 'POST',
        body: JSON.stringify({ tabletKey, staffId, pin }),
      })
      applyTokens(tokens)
    },
    [applyTokens],
  )

  const loginByEmail = useCallback(
    async (email: string, password: string): Promise<void> => {
      const tokens = await requestJson<AuthTokens>('/auth/staff/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      })
      applyTokens(tokens)
    },
    [applyTokens],
  )

  const loginByTicket = useCallback(
    async (ticket: string, others: readonly string[]): Promise<void> => {
      const tokens = await requestJson<AuthTokens>('/auth/staff/pos-ticket', {
        method: 'POST',
        body: JSON.stringify({ ticket, others }),
      })
      applyTokens(tokens)
    },
    [applyTokens],
  )

  const loginByPosLink = useCallback(
    async (linkToken: string, email: string, password: string): Promise<void> => {
      const tokens = await requestJson<AuthTokens>('/auth/staff/pos-link', {
        method: 'POST',
        body: JSON.stringify({ linkToken, email, password }),
      })
      applyTokens(tokens)
    },
    [applyTokens],
  )

  const authFetch = useCallback(
    async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
      const withToken = (token: string): RequestInit => ({
        ...init,
        headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` },
      })

      const current = sessionRef.current
      if (current === null) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Сессия не установлена')
      }

      try {
        return await requestJson<T>(path, withToken(current.accessToken))
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) {
          throw error
        }

        const renewed = await refreshSession()

        return requestJson<T>(path, withToken(renewed.accessToken))
      }
    },
    [refreshSession],
  )

  /**
   * Поток от имени сессии. Та же логика обновления токена, что у `authFetch`,
   * но ответ отдаётся целиком: тело читает вызывающий.
   */
  const authStream = useCallback(
    async (path: string, init: RequestInit = {}): Promise<Response> => {
      const withToken = (token: string): RequestInit => ({
        ...init,
        headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` },
      })

      const current = sessionRef.current

      if (current === null) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Сессия не установлена')
      }

      const open = async (token: string): Promise<Response> => {
        const response = await fetch(`${getApiUrl()}${path}`, withToken(token))

        if (!response.ok) {
          throw new ApiError(response.status, 'STREAM_FAILED', `Поток ${path} не открылся`)
        }

        return response
      }

      try {
        return await open(current.accessToken)
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) {
          throw error
        }

        const renewed = await refreshSession()

        return open(renewed.accessToken)
      }
    },
    [refreshSession],
  )

  const switchVenue = useCallback(
    async (tenantId: string, path?: string): Promise<void> => {
      const tokens = await authFetch<AuthTokens>('/auth/staff/venues/switch', {
        method: 'POST',
        body: JSON.stringify({ tenantId }),
      })
      // Выбрали заведение — его и показываем, а не снова всю сеть.
      setNetworkView('one')
      await reopenIn(tokens, path)
    },
    [authFetch],
  )

  const redeemOwnerCode = useCallback(async (claimToken: string): Promise<boolean> => {
    const { tokens } = await requestJson<OwnerCodeRedeemed>('/auth/owner-app/redeem', {
      method: 'POST',
      body: JSON.stringify({ claimToken }),
    })
    if (tokens === null) {
      return false
    }
    setNetworkView('all')
    return reopenIn(tokens)
  }, [])

  const logout = useCallback(() => {
    const refreshToken = readStoredRefresh()
    dropSession()
    setStatus('ready')
    if (refreshToken !== null) {
      // Сервер закрывает вход и для уже выданного токена. Связи нет — здесь мы всё равно вышли.
      void requestJson('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
        keepalive: true,
      }).catch(() => undefined)
    }
  }, [dropSession])

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      session,
      login,
      loginByTablet,
      loginByEmail,
      loginByTicket,
      loginByPosLink,
      switchVenue,
      redeemOwnerCode,
      logout,
      restore,
      authFetch,
      authStream,
    }),
    [
      authFetch,
      authStream,
      login,
      loginByTablet,
      loginByEmail,
      loginByTicket,
      loginByPosLink,
      switchVenue,
      redeemOwnerCode,
      logout,
      restore,
      session,
      status,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
