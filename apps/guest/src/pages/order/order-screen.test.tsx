import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

import { I18nContext } from '../../shared/i18n/i18n-context'
import { frameRefused } from '../../shared/order/embed'
import { SessionContext, type SessionContextValue } from '../../shared/session/session-context'
import { TelegramBack } from '../../shared/telegram/telegram-back'
import { Page } from './Page'

const KEFIR = 'https://kefir.asia'
const TARGET = { url: `${KEFIR}/`, name: 'Kefir', venueId: 'v1', orderNumber: 412 }

const authPost = vi.fn()

const show = async (state: unknown = TARGET) => {
  const router = createMemoryRouter(
    [
      { path: '/', element: <p>карта</p> },
      {
        path: '/order',
        element: (
          <>
            <TelegramBack />
            <Page />
          </>
        ),
      },
    ],
    { initialEntries: ['/', { pathname: '/order', state }] },
  )
  const session = {
    status: 'ready',
    session: { accessToken: 't', guest: {} },
    authPost,
  } as unknown as SessionContextValue
  render(
    <I18nContext.Provider value={{ locale: 'ru', setLocale: () => undefined }}>
      <QueryClientProvider client={new QueryClient()}>
        <SessionContext.Provider value={session}>
          <RouterProvider router={router} />
        </SessionContext.Provider>
      </QueryClientProvider>
    </I18nContext.Provider>,
  )
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
  return router
}

const frame = (): HTMLIFrameElement => screen.getByTitle('Kefir')

const say = (data: Record<string, unknown>, origin = KEFIR): void => {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { tnSite: 1, ...data },
        origin,
        source: frame().contentWindow,
      }),
    )
  })
}

const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

beforeEach(() => {
  vi.useFakeTimers()
  authPost.mockReset().mockResolvedValue({ url: `${KEFIR}/#lt=abc` })
})

/** Telegram с кнопкой «назад»; возвращает нажатие на неё. */
const inTelegram = (app: Record<string, unknown> = {}) => {
  const pressed = new Set<() => void>()
  const button = {
    show: vi.fn(),
    hide: vi.fn(),
    onClick: (fn: () => void) => pressed.add(fn),
    offClick: (fn: () => void) => pressed.delete(fn),
  }
  vi.stubGlobal('Telegram', {
    WebApp: { BackButton: button, isVersionAtLeast: () => true, ...app },
  })
  const press = (): void => {
    act(() => {
      pressed.forEach((fn) => {
        fn()
      })
    })
  }
  return { button, pressed, press }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  window.localStorage.clear()
})

describe('экран заказа', () => {
  it('открывает сайт с билетом и номером заказа, прячет заставку по «shown»', async () => {
    await show()

    expect(frame().getAttribute('src')).toBe(`${KEFIR}/#lt=abc&lo=412`)
    expect(frame().getAttribute('name')).toBe(`positive-loyalty|ru|${window.location.origin}`)
    expect(screen.getByRole('heading', { name: 'Kefir' })).toBeTruthy()
    say({ type: 'ready', store: true })
    expect(screen.getByRole('status')).toBeTruthy()
    say({ type: 'shown' })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('билет не дали или он на чужой адрес — голый сайт', async () => {
    authPost.mockRejectedValue(new Error('сеть'))
    await show()
    expect(frame().getAttribute('src')).toBe(TARGET.url)
    cleanup()

    authPost.mockResolvedValue({ url: 'https://evil.example/#lt=abc' })
    await show()
    expect(frame().getAttribute('src')).toBe(TARGET.url)
  })

  it('запрос билета завис — меню открывается без него, поздний билет не перезагружает', async () => {
    let answer: (issued: { url: string }) => void = () => undefined
    authPost.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    await show()
    expect(screen.queryByTitle('Kefir')).toBeNull()
    await pass(7_000)
    expect(frame().getAttribute('src')).toBe(TARGET.url)

    answer({ url: `${KEFIR}/#lt=abc` })
    await pass(0)
    expect(frame().getAttribute('src')).toBe(TARGET.url)
  })

  it('сайт загрузился, но молчит — предлагает отдельное окно и помнит отказ', async () => {
    await show()
    fireEvent.load(frame())
    await pass(2_100)

    expect(screen.getByRole('alert').textContent).toContain('Меню не открылось')
    expect(screen.getByRole('button', { name: 'Открыть сайт' })).toBeTruthy()
    expect(frameRefused(KEFIR)).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: /ещё раз/ }))
    await pass(0)
    say({ type: 'ready', store: true })
    expect(frameRefused(KEFIR)).toBe(false)
  })

  it('хранилище во фрейме закрыто — тоже отдельное окно', async () => {
    await show()
    say({ type: 'ready', store: false })
    expect(screen.getByRole('alert')).toBeTruthy()
  })

  it('чужое сообщение ничего не меняет; медленная сеть отказом не считается', async () => {
    await show()
    say({ type: 'ready', store: true }, 'https://evil.example')
    await pass(25_100)
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(frameRefused(KEFIR)).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: /ещё раз/ }))
    await pass(0)
    expect(authPost).toHaveBeenCalledTimes(2)
    expect(frame()).toBeTruthy()
  })

  it('оплата — отдельным окном, меню остаётся, полоска открывает её снова', async () => {
    const replace = vi.fn()
    const open = vi
      .spyOn(window, 'open')
      .mockReturnValue({ opener: null, location: { replace } } as never)
    await show()
    say({ type: 'ready', store: true })
    say({ type: 'shown' })
    say({ type: 'open', url: 'https://checkout.stripe.com/c/1', kind: 'pay' })
    await pass(0)

    expect(replace).toHaveBeenCalledWith('https://checkout.stripe.com/c/1')
    expect(frame()).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Открыть оплату' }))
    await pass(0)
    expect(open).toHaveBeenCalledTimes(2)
    say({ type: 'paid' })
    expect(screen.queryByRole('button', { name: 'Открыть оплату' })).toBeNull()
  })

  it('«закрыть» с сайта и «назад» уводят на карту', async () => {
    const router = await show()
    say({ type: 'ready', store: true })
    say({ type: 'close' })
    await pass(10)
    expect(router.state.location.pathname).toBe('/')
  })

  it('в Telegram своей полоски нет, стрелка Telegram уводит на карту', async () => {
    const { button, pressed, press } = inTelegram()
    const router = await show()

    expect(screen.queryByRole('heading', { name: 'Kefir' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Назад' })).toBeNull()
    expect(button.show).toHaveBeenCalled()
    expect(pressed.size).toBe(1)
    press()
    await pass(10)
    expect(router.state.location.pathname).toBe('/')
    expect(pressed.size).toBe(0)
    expect(button.hide).toHaveBeenCalled()
  })

  const shown = (ready: Record<string, unknown>) => {
    const ask = vi.spyOn(frame().contentWindow!, 'postMessage').mockReturnValue(undefined)
    say({ type: 'ready', store: true, ...ready })
    say({ type: 'shown' })
    return ask
  }

  it('стрелка Telegram: сайт закрывает слои по одному, нечего закрывать — карта', async () => {
    const { press } = inTelegram()
    const router = await show()
    const ask = shown({ back: true })

    for (const layer of [1, 2, 3]) {
      press()
      expect(ask).toHaveBeenCalledTimes(layer)
      expect(ask).toHaveBeenLastCalledWith({ tnApp: 1, type: 'back' }, KEFIR)
      say({ type: 'back', handled: true })
      await pass(2_000)
      expect(router.state.location.pathname).toBe('/order')
    }
    press()
    say({ type: 'back', handled: false })
    await pass(10)
    expect(router.state.location.pathname).toBe('/')
  })

  it('старый сайт закрывать не умеет — стрелка сразу ведёт на карту', async () => {
    const { press } = inTelegram()
    const router = await show()
    const ask = shown({})
    press()
    await pass(10)
    expect(ask).not.toHaveBeenCalled()
    expect(router.state.location.pathname).toBe('/')
  })

  it('сайт завис и не ответил — через секунду карта', async () => {
    const { press } = inTelegram()
    const router = await show()
    const ask = shown({ back: true })
    press()
    press()
    expect(ask).toHaveBeenCalledOnce()
    await pass(900)
    expect(router.state.location.pathname).toBe('/order')
    await pass(200)
    expect(router.state.location.pathname).toBe('/')
  })

  it('в Telegram сайт не открылся — полоска возвращается', async () => {
    inTelegram()
    await show()
    say({ type: 'ready', store: false })
    expect(screen.getByRole('heading', { name: 'Kefir' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Назад' })).toBeTruthy()
  })

  it.each([
    ['старый клиент', { isVersionAtLeast: () => false }],
    ['клиент без кнопки', { BackButton: undefined }],
    ['во весь экран', { isFullscreen: true }],
  ])('Telegram, %s — полоска остаётся', async (_, app) => {
    inTelegram(app)
    await show()
    expect(screen.getByRole('button', { name: 'Назад' })).toBeTruthy()
  })

  it('открыли адрес без заведения — карта', async () => {
    const router = await show(null)
    expect(router.state.location.pathname).toBe('/')
  })
})
