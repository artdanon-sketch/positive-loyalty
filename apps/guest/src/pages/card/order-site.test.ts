import { afterEach, describe, expect, it, vi } from 'vitest'

import { openOrderSite, orderSiteTarget } from './order-site'

const BARE = 'https://kefir.asia/'
const WITH_TICKET = 'https://kefir.asia/#lt=abc'

type TestWindow = Window & { Capacitor?: unknown; Telegram?: unknown }

const setCapacitor = (open: ((o: { url: string }) => Promise<void>) | null): void => {
  ;(window as TestWindow).Capacitor =
    open === null
      ? undefined
      : { isPluginAvailable: (name: string) => name === 'Browser', Plugins: { Browser: { open } } }
}

afterEach(() => {
  delete (window as TestWindow).Capacitor
  delete (window as TestWindow).Telegram
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('куда открывать сайт заведения', () => {
  it('веб — новая вкладка, Telegram — то же окно', () => {
    expect(orderSiteTarget()).toBe('new-tab')
    ;(window as TestWindow).Telegram = { WebApp: {} }
    expect(orderSiteTarget()).toBe('same-window')
  })
})

describe('openOrderSite', () => {
  it('новая вкладка открыта ДО запроса билета, потом получает адрес с билетом', async () => {
    const replace = vi.fn()
    const tab = { opener: {}, location: { replace } } as unknown as Window
    const open = vi.spyOn(window, 'open').mockReturnValue(tab)
    let openedBeforeTicket = false

    await openOrderSite(BARE, () => {
      openedBeforeTicket = open.mock.calls.length === 1
      return Promise.resolve(WITH_TICKET)
    })

    expect(openedBeforeTicket).toBe(true)
    expect(tab.opener).toBeNull()
    expect(replace).toHaveBeenCalledWith(WITH_TICKET)
  })

  it('билет не дали — голый адрес', async () => {
    const replace = vi.fn()
    vi.spyOn(window, 'open').mockReturnValue({ opener: null, location: { replace } } as never)

    await openOrderSite(BARE, () => Promise.reject(new Error('сеть')))

    expect(replace).toHaveBeenCalledWith(BARE)
  })

  it('не участник — без запроса, сразу голый адрес', async () => {
    const replace = vi.fn()
    vi.spyOn(window, 'open').mockReturnValue({ opener: null, location: { replace } } as never)

    await openOrderSite(BARE, null)

    expect(replace).toHaveBeenCalledWith(BARE)
  })

  it('вкладку запретили — открываем адрес обычной ссылкой', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)

    await openOrderSite(BARE, () => Promise.resolve(WITH_TICKET))

    expect(open).toHaveBeenLastCalledWith(WITH_TICKET, '_blank', 'noopener,noreferrer')
  })

  it('APK с модулем Browser — окно внутри приложения, вкладка не открывается', async () => {
    const browserOpen = vi.fn(() => Promise.resolve())
    setCapacitor(browserOpen)
    const open = vi.spyOn(window, 'open')

    await openOrderSite(BARE, () => Promise.resolve(WITH_TICKET), 'in-app')

    expect(browserOpen).toHaveBeenCalledWith({ url: WITH_TICKET })
    expect(open).not.toHaveBeenCalled()
  })
})
