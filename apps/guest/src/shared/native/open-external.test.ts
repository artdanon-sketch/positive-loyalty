import { afterEach, describe, expect, it, vi } from 'vitest'

import { externalTarget, openExternal } from './open-external'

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

describe('куда открывать чужой сайт', () => {
  it('веб — новая вкладка, Telegram — его openLink', () => {
    expect(externalTarget()).toBe('new-tab')
    ;(window as TestWindow).Telegram = { WebApp: {} }
    expect(externalTarget()).toBe('telegram')
  })
})

describe('openExternal', () => {
  it('новая вкладка открыта ДО запроса билета, потом получает адрес с билетом', async () => {
    const replace = vi.fn()
    const tab = { opener: {}, location: { replace } } as unknown as Window
    const open = vi.spyOn(window, 'open').mockReturnValue(tab)
    let openedBeforeTicket = false

    await openExternal(BARE, () => {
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

    await openExternal(BARE, () => Promise.reject(new Error('сеть')))

    expect(replace).toHaveBeenCalledWith(BARE)
  })

  it('адрес без отложенной части — сразу он', async () => {
    const replace = vi.fn()
    vi.spyOn(window, 'open').mockReturnValue({ opener: null, location: { replace } } as never)

    await openExternal(BARE)

    expect(replace).toHaveBeenCalledWith(BARE)
  })

  it('вкладку запретили — открываем адрес обычной ссылкой', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)

    await openExternal(BARE, () => Promise.resolve(WITH_TICKET))

    expect(open).toHaveBeenLastCalledWith(WITH_TICKET, '_blank', 'noopener,noreferrer')
  })

  it('APK с модулем Browser — окно внутри приложения, вкладка не открывается', async () => {
    const browserOpen = vi.fn(() => Promise.resolve())
    setCapacitor(browserOpen)
    const open = vi.spyOn(window, 'open')

    await openExternal(BARE, () => Promise.resolve(WITH_TICKET), 'in-app')

    expect(browserOpen).toHaveBeenCalledWith({ url: WITH_TICKET })
    expect(open).not.toHaveBeenCalled()
  })

  it('Telegram — ссылка через openLink, окно карты остаётся', async () => {
    const openLink = vi.fn()
    ;(window as TestWindow).Telegram = { WebApp: { openLink } }
    const open = vi.spyOn(window, 'open')

    await openExternal(BARE, () => Promise.resolve(WITH_TICKET), 'telegram')

    expect(openLink).toHaveBeenCalledWith(WITH_TICKET)
    expect(open).not.toHaveBeenCalled()
  })

  it('старый Telegram без openLink — переход в том же окне', async () => {
    ;(window as TestWindow).Telegram = { WebApp: {} }
    const assign = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign })

    await openExternal(BARE, () => Promise.resolve(WITH_TICKET), 'telegram')

    expect(assign).toHaveBeenCalledWith(WITH_TICKET)
  })

  it('APK без модуля Browser — тот же экран: оболочка отдаст адрес системному браузеру', async () => {
    const assign = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign })

    await openExternal(BARE, () => Promise.resolve(WITH_TICKET), 'in-app')

    expect(assign).toHaveBeenCalledWith(WITH_TICKET)
  })
})
