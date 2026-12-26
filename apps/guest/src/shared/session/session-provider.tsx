import {
  GuestAuthResult,
  isSameLogin,
  OtpRequestResult,
  TelegramClaimResult,
  TelegramLoginStartResult,
} from '@positive/contracts'
import type { TelegramLoginState } from '@positive/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { z, type ZodType } from 'zod'

import { ApiError, apiRequest, isStaleApiRejection } from '../api/api-client'
import { forgetLastCard, setLastCardOwner } from '../errors/last-card'
import { useLocale } from '../i18n/i18n-context'
import { storedLoginIsForeign } from '../telegram/telegram-owner'
import { SessionContext } from './session-context'
import type { GuestSession, SessionContextValue, SessionStatus } from './session-context'

/**
 * Провайдер гостевой сессии.
 *
 * Access-токен живёт только в памяти, refresh — в localStorage. Тот же размен,
 * что в бэк-офисе, и по тем же причинам: без хранения refresh гость терял бы
 * карту при каждом закрытии вкладки, а красть его менее полезно — он
 * одноразовый, и повтор отозванного гасит всю цепочку на сервере.
 *
 * Для гостя это критичнее, чем для сотрудника: карта открывается у кассы,
 * в спешке, часто на чужом Wi-Fi. Повторный вход по SMS в этот момент —
 * это потерянная продажа.
 */

const REFRESH_STORAGE_KEY = 'positive.guest.refresh'

/** Дольше не ждём: под замком стоят и соседние вкладки. Повтор токена сервер прощает минуту. */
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
    // Приватный режим Safari: сессия проживёт до закрытия вкладки. Это честно
    // и лучше, чем падение на старте.
  }
}

/**
 * Ротация refresh — под замком на все вкладки (ревью круга 1, Ж2). Две вкладки
 * с общим localStorage, обновлённые почти одновременно, иначе предъявят один и
 * тот же refresh: вторая придёт с уже ротированным, сервер сочтёт это кражей и
 * погасит цепочку — выкинет обе. Под замком вторая читает токен, который первая
 * уже записала. Без `navigator.locks` (старые браузеры, тесты) — без замка.
 */
const withRefreshLock = async <T,>(work: () => Promise<T>): Promise<T> => {
  if (typeof navigator === 'undefined' || !('locks' in navigator)) {
    return work()
  }
  let result: T | undefined
  await navigator.locks.request('positive.guest.refresh', async () => {
    result = await work()
  })
  return result as T
}

/**
 * Сессию стираем, только когда сервер её отверг. Сетевая ошибка — мобильный
 * интернет на острове, «Wi-Fi есть, интернета нет» — не повод выкидывать гостя на
 * вход: refresh остаётся, следующая попытка его использует.
 */
const isRejected = (error: unknown): boolean =>
  error instanceof ApiError && (error.status === 401 || error.status === 403)

const requestTokens = async (refreshToken: string): Promise<GuestAuthResult> => {
  const abort = new AbortController()
  const timer = window.setTimeout(() => {
    abort.abort()
  }, REFRESH_TIMEOUT_MS)
  try {
    return await apiRequest('/auth/otp/refresh', GuestAuthResult, {
      method: 'POST',
      body: { refreshToken },
      signal: abort.signal,
    })
  } finally {
    window.clearTimeout(timer)
  }
}

export function SessionProvider({ children }: { children: ReactNode }): ReactElement {
  const [status, setStatus] = useState<SessionStatus>('restoring')
  const [session, setSession] = useState<GuestSession | null>(null)
  const [failure, setFailure] = useState<unknown>(null)
  // Язык экрана входа уходит в подтверждение кода: новый гость получит его в профиль.
  const locale = useLocale()

  // Зеркало состояния для authGet: его зовут из queryFn, и замыкание на
  // устаревший токен даёт «работает, пока не мигнёт». Пишется только в
  // обработчиках, никогда в рендере.
  const sessionRef = useRef<GuestSession | null>(null)

  /**
   * Один рефреш на всех. Два параллельных 401 (карта и кошелёк грузятся
   * одновременно) иначе устроят гонку ротации: второй запрос придёт со старым
   * токеном, сервер расценит это как кражу и погасит цепочку — гость окажется
   * разлогинен нашей же параллельностью.
   */
  const refreshInFlight = useRef<Promise<GuestSession | null> | null>(null)

  const queryClient = useQueryClient()
  // Чей кошелёк, код и приглашение лежат в памяти страницы. Вышел или вошёл другой — их быть
  // не должно: чужой код карты на экране касса примет за этого гостя.
  const owner = useRef<string | null>(null)
  const forgetGuest = useCallback(() => {
    owner.current = null
    queryClient.removeQueries({ queryKey: ['guest'] })
  }, [queryClient])

  const applyTokens = useCallback(
    (tokens: GuestAuthResult): GuestSession => {
      if (owner.current !== null && owner.current !== tokens.guest.id) {
        forgetGuest()
      }
      owner.current = tokens.guest.id
      const next: GuestSession = { accessToken: tokens.accessToken, guest: tokens.guest }
      writeStoredRefresh(tokens.refreshToken)
      sessionRef.current = next
      setLastCardOwner(tokens.guest.id)
      setSession(next)
      setStatus('ready')
      return next
    },
    [forgetGuest],
  )

  /** Забыть сессию в памяти; refresh в хранилище остаётся. */
  const clearSession = useCallback(() => {
    sessionRef.current = null
    setSession(null)
  }, [])

  const dropSession = useCallback(() => {
    writeStoredRefresh(null)
    forgetLastCard()
    clearSession()
    forgetGuest()
    setStatus('ready')
  }, [clearSession, forgetGuest])

  /** Гость вышел сам: вход закрывается и на сервере, украденный refresh уже не откроет карту. */
  const signOut = useCallback(() => {
    const refreshToken = readStoredRefresh()
    dropSession()
    if (refreshToken !== null) {
      void apiRequest('/auth/otp/logout', z.unknown(), {
        method: 'POST',
        body: { refreshToken },
      }).catch(() => undefined)
    }
  }, [dropSession])

  const refreshSession = useCallback((): Promise<GuestSession | null> => {
    const running = refreshInFlight.current
    if (running !== null) {
      return running
    }

    if (readStoredRefresh() === null || storedLoginIsForeign()) {
      // Входа нет или он чужой: соседняя вкладка могла выйти, а телефон — быть на двоих. Без
      // смены состояния экран «связь потерялась» повторял бы попытки вечно. Не синхронно:
      // путь вызывается из эффекта монтирования, а setState в эффекте каскадит рендеры.
      return Promise.resolve().then(() => {
        clearSession()
        setStatus('ready')
        return null
      })
    }

    const attempt = (async (): Promise<GuestSession | null> => {
      try {
        return await withRefreshLock(async () => {
          // Читаем под замком: соседняя вкладка могла уже ротировать токен.
          let stored = readStoredRefresh()
          while (stored !== null) {
            const tokens = await requestTokens(stored)
            const now = readStoredRefresh()
            // Без замка соседняя вкладка могла записать звено того же входа: наш ответ позже,
            // её звено сервер уже заменил, и предъявлять его нельзя.
            if (now !== null && (now === stored || isSameLogin(now, tokens.refreshToken))) {
              return applyTokens(tokens)
            }
            // Пока ждали, гость вышел или вошёл заново: ответ поверх того входа не кладём.
            stored = now
          }
          clearSession()
          setStatus('ready')
          return null
        })
      } catch (error) {
        // Сеть: токен сохраняем и пробуем снова с экрана «связь потерялась» — вход у
        // гостя есть, просить его войти заново было бы неправдой. Сервер вход отверг —
        // говорим, что он истёк, а не молча показываем кнопки.
        if (isRejected(error)) {
          dropSession()
        } else {
          clearSession()
        }
        setFailure(error)
        setStatus('failed')
        return null
      } finally {
        refreshInFlight.current = null
      }
    })()

    refreshInFlight.current = attempt
    return attempt
  }, [applyTokens, clearSession, dropSession])

  useEffect(() => {
    void refreshSession().finally(() => {
      setStatus((now) => (now === 'restoring' ? 'ready' : now))
    })
  }, [refreshSession])

  const requestCode = useCallback(
    async (phone: string): Promise<{ requestId: string; devCode?: string }> => {
      const result = await apiRequest('/auth/otp/request', OtpRequestResult, {
        method: 'POST',
        body: { phone },
      })

      return {
        requestId: result.requestId,
        ...(result.devCode === undefined ? {} : { devCode: result.devCode }),
      }
    },
    [],
  )

  const verifyCode = useCallback(
    async (requestId: string, code: string): Promise<void> => {
      const verify = (body: Record<string, string>) =>
        apiRequest('/auth/otp/verify', GuestAuthResult, { method: 'POST', body })
      let tokens
      try {
        tokens = await verify({ requestId, code, locale })
      } catch (error) {
        // API старше карты (выложили не по порядку или откатили) не знает `locale`
        // и отбивает строгой схемой — вход не должен закрыться для всех: повтор
        // без языка. Убрать, когда API без `locale` не останется нигде.
        if (isStaleApiRejection(error)) {
          tokens = await verify({ requestId, code })
        } else {
          throw error
        }
      }
      applyTokens(tokens)
    },
    [applyTokens, locale],
  )

  const signInWithGoogle = useCallback(
    async (idToken: string): Promise<void> => {
      const tokens = await apiRequest('/auth/social/google', GuestAuthResult, {
        method: 'POST',
        body: { idToken },
      })
      applyTokens(tokens)
    },
    [applyTokens],
  )

  /**
   * Вход из мини-приложения Telegram: один запрос вместо обмена ссылками.
   * Личность подтвердил сам Telegram, приложению остаётся передать подпись.
   */
  const signInWithTelegramMiniApp = useCallback(
    async (initData: string): Promise<void> => {
      const tokens = await apiRequest('/auth/social/telegram/mini-app', GuestAuthResult, {
        method: 'POST',
        body: { initData },
      })
      applyTokens(tokens)
    },
    [applyTokens],
  )

  const startTelegramLogin = useCallback(
    async (): Promise<TelegramLoginStartResult> =>
      apiRequest('/auth/social/telegram/start', TelegramLoginStartResult, { method: 'POST' }),
    [],
  )

  /**
   * Один вопрос «уже?». Цикл живёт в экране, а не здесь: как часто и сколько
   * спрашивать — это поведение интерфейса, а не работа с сессией.
   */
  const pollTelegramLogin = useCallback(
    async (requestId: string, claimSecret: string): Promise<TelegramLoginState> => {
      const result = await apiRequest('/auth/social/telegram/claim', TelegramClaimResult, {
        method: 'POST',
        body: { requestId, claimSecret },
      })

      if (result.state === 'READY' && result.session !== null) {
        applyTokens(result.session)
      }

      return result.state
    },
    [applyTokens],
  )

  /** Запрос от имени гостя: токен, на 401 — одно обновление сессии и повтор. */
  const authRequest = useCallback(
    async <T,>(
      path: string,
      schema: ZodType<T>,
      options: { readonly method: 'GET' | 'POST' | 'PUT'; readonly body?: unknown },
    ): Promise<T> => {
      const current = sessionRef.current
      if (current === null) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Сессия не установлена')
      }

      try {
        return await apiRequest(path, schema, { ...options, token: current.accessToken })
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) {
          throw error
        }

        // refreshSession сам решает, стирать ли сессию: только если сервер её отверг.
        const renewed = await refreshSession()
        if (renewed === null) {
          throw error
        }

        return apiRequest(path, schema, { ...options, token: renewed.accessToken })
      }
    },
    [refreshSession],
  )

  const authGet = useCallback(
    async <T,>(path: string, schema: ZodType<T>): Promise<T> =>
      authRequest(path, schema, { method: 'GET' }),
    [authRequest],
  )

  const authPost = useCallback(
    async <T,>(path: string, body: unknown, schema: ZodType<T>): Promise<T> =>
      authRequest(path, schema, { method: 'POST', body }),
    [authRequest],
  )

  const authPut = useCallback(
    async <T,>(path: string, body: unknown, schema: ZodType<T>): Promise<T> =>
      authRequest(path, schema, { method: 'PUT', body }),
    [authRequest],
  )

  const restore = useCallback((): void => {
    void refreshSession()
  }, [refreshSession])

  const value = useMemo<SessionContextValue>(
    () => ({
      status,
      session,
      failure,
      restore,
      requestCode,
      verifyCode,
      signInWithGoogle,
      signInWithTelegramMiniApp,
      startTelegramLogin,
      pollTelegramLogin,
      signOut,
      authGet,
      authPost,
      authPut,
    }),
    [
      authGet,
      authPost,
      authPut,
      failure,
      pollTelegramLogin,
      requestCode,
      restore,
      session,
      signInWithGoogle,
      signInWithTelegramMiniApp,
      signOut,
      startTelegramLogin,
      status,
      verifyCode,
    ],
  )

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}
