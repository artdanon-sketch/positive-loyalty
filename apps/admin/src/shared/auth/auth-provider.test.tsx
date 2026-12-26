import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AuthProvider } from './auth-provider'
import { useAuth } from './auth-context'

/**
 * Вход не теряется от перезагрузки, соседней вкладки и обрыва связи (27.12.2026).
 * Как повтор понимает сервер — session-replay-app-role в API.
 */

const REFRESH = 'positive.admin.refresh'
const TENANT = '00000000-0000-4000-8000-0000000000a1'

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const tokens = (n: number) => ({
  accessToken: `access-${n}`,
  refreshToken: `refresh-${n}`,
  expiresIn: 28_800,
  subject: { staffId: 's', displayName: 'Владелец', role: 'OWNER', tenantId: TENANT },
})
const rejected = (): Response => json({ error: { code: 'UNAUTHORIZED', message: 'нет' } }, 401)

type Answer = (body: { refreshToken?: string }) => Response | Promise<Response>

const stub = (routes: Record<string, Answer>) => {
  const calls: Array<{ path: string; refreshToken: string | undefined }> = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.replace(/^https?:\/\/[^/]+\/v1/, '')
    const body = JSON.parse((init?.body as string | undefined) ?? '{}') as { refreshToken?: string }
    calls.push({ path, refreshToken: body.refreshToken })
    return (await routes[path]?.(body)) ?? json({}, 404)
  })
  return calls
}

function Probe() {
  const auth = useAuth()
  return (
    <>
      <output>{`${auth.status}:${auth.session?.accessToken ?? 'нет'}`}</output>
      <button onClick={auth.logout}>выйти</button>
      <button
        onClick={() => {
          void auth.authFetch('/x').catch(() => undefined)
        }}
      >
        запрос
      </button>
      <button
        onClick={() => {
          void auth.loginByEmail('a', 'b')
        }}
      >
        войти
      </button>
    </>
  )
}

const open = () =>
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  )
const stored = (): string | null => window.localStorage.getItem(REFRESH)
const sees = (text: string) =>
  waitFor(() => {
    expect(screen.getAllByRole('status').map((node) => node.textContent)).toContain(text)
  })

beforeEach(() => {
  window.localStorage.setItem(REFRESH, 'refresh-0')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe('Восстановление входа', () => {
  it('ОБРЫВ СВЯЗИ НЕ СТИРАЕТ ВХОД, А СВЯЗЬ ВЕРНУЛАСЬ — ОТКРЫВАЕТСЯ САМ', async () => {
    let online = false
    stub({
      '/auth/refresh': () => {
        if (!online) {
          throw new TypeError('Failed to fetch')
        }
        return json(tokens(1))
      },
    })
    open()
    await sees('offline:нет')
    expect(stored()).toBe('refresh-0')

    online = true
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await sees('ready:access-1')
    expect(stored()).toBe('refresh-1')
  })

  it.each([
    ['500 с конвертом', () => json({ error: { code: 'X', message: 'x' } }, 500)],
    ['502 страницей прокси', () => new Response('<html>', { status: 502 })],
  ])('сервер перезапускается (%s) — вход остаётся', async (_name, answer) => {
    stub({ '/auth/refresh': answer })
    open()
    await sees('offline:нет')
    expect(stored()).toBe('refresh-0')
  })

  it('сервер вход отверг — вот тогда экран входа', async () => {
    stub({ '/auth/refresh': rejected })
    open()
    await sees('ready:нет')
    expect(stored()).toBeNull()
  })

  it('ответа нет пятнадцать секунд — не ждём вечно', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'))
          })
        }),
    )
    open()
    await act(() => vi.advanceTimersByTimeAsync(15_100))
    expect(screen.getByRole('status').textContent).toBe('offline:нет')
    expect(stored()).toBe('refresh-0')
  })
})

describe('Две вкладки', () => {
  it('ВТОРАЯ ЖДЁТ ПЕРВУЮ И ИДЁТ УЖЕ С НОВЫМ ТОКЕНОМ', async () => {
    // Замок браузера на все вкладки: очередь по имени.
    let queue: Promise<unknown> = Promise.resolve()
    vi.stubGlobal('navigator', {
      ...window.navigator,
      locks: {
        request: (_name: string, work: () => Promise<void>) => {
          const turn = queue.then(work)
          queue = turn.catch(() => undefined)
          return turn
        },
      },
    })
    let issued = 0
    const calls = stub({ '/auth/refresh': () => json(tokens((issued += 1))) })
    open()
    open()
    await sees('ready:access-2')
    expect(calls.map((call) => call.refreshToken)).toEqual(['refresh-0', 'refresh-1'])
    expect(stored()).toBe('refresh-2')
  })

  it('вошли заново, пока ждали обновления, — старый ответ новый вход не затирает', async () => {
    let answer: (response: Response) => void = () => undefined
    const calls = stub({
      '/auth/refresh': ({ refreshToken }) =>
        refreshToken === 'refresh-0'
          ? new Promise<Response>((resolve) => {
              answer = resolve
            })
          : json(tokens(8)),
      '/auth/staff/login': () => json(tokens(7)),
    })
    open()
    fireEvent.click(screen.getByText('войти'))
    await sees('ready:access-7')
    answer(json(tokens(1)))
    await sees('ready:access-8')
    expect(calls.at(-1)?.refreshToken).toBe('refresh-7')
    expect(stored()).toBe('refresh-8')
  })
})

describe('Две вкладки без замка браузера', () => {
  it('СОСЕДНЯЯ УСПЕЛА ЗАПИСАТЬ СВОЁ ЗВЕНО ТОГО ЖЕ ВХОДА — ЕГО НЕ ПРЕДЪЯВЛЯЕМ', async () => {
    const link = (n: number) => `h.${btoa(JSON.stringify({ familyId: 'one', n }))}.s`
    window.localStorage.setItem(REFRESH, link(0))
    let answer: (response: Response) => void = () => undefined
    const calls = stub({
      '/auth/refresh': () =>
        new Promise<Response>((resolve) => {
          answer = resolve
        }),
    })
    open()
    // Соседняя получила ответ раньше; сервер её звено уже заменил нашим.
    window.localStorage.setItem(REFRESH, link(1))
    answer(json({ ...tokens(2), refreshToken: link(2) }))

    await sees('ready:access-2')
    expect(calls).toHaveLength(1)
    expect(stored()).toBe(link(2))
  })
})

describe('Посреди работы', () => {
  it('ТОКЕН ИСТЁК, А СВЯЗИ НЕТ — ЭКРАН ОСТАЁТСЯ', async () => {
    let first = true
    const calls = stub({
      '/auth/refresh': () => {
        if (first) {
          first = false
          return json(tokens(1))
        }
        throw new TypeError('Failed to fetch')
      },
      '/x': rejected,
    })
    open()
    await sees('ready:access-1')
    fireEvent.click(screen.getByText('запрос'))
    await waitFor(() => {
      expect(calls.filter((call) => call.path === '/auth/refresh')).toHaveLength(2)
    })
    await sees('ready:access-1')
    expect(stored()).toBe('refresh-1')
  })
})

describe('Выход', () => {
  it('ВЫХОД ЗАКРЫВАЕТ ВХОД И НА СЕРВЕРЕ', async () => {
    const calls = stub({
      '/auth/refresh': () => json(tokens(1)),
      '/auth/logout': () => new Response(null, { status: 204 }),
    })
    open()
    await sees('ready:access-1')
    fireEvent.click(screen.getByText('выйти'))
    await sees('ready:нет')
    expect(stored()).toBeNull()
    expect(calls.at(-1)).toEqual({ path: '/auth/logout', refreshToken: 'refresh-1' })
  })

  it('вышли, пока шло обновление, — ответ вход не возвращает', async () => {
    let answer: (response: Response) => void = () => undefined
    stub({
      '/auth/refresh': () =>
        new Promise<Response>((resolve) => {
          answer = resolve
        }),
      '/auth/logout': () => new Response(null, { status: 204 }),
    })
    open()
    fireEvent.click(screen.getByText('выйти'))
    await act(async () => {
      answer(json(tokens(1)))
      await Promise.resolve()
    })
    await sees('ready:нет')
    expect(stored()).toBeNull()
  })
})
