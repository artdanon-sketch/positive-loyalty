import { afterEach, describe, expect, it, vi } from 'vitest'

import { loadTelegram } from './load-script'
import { insideTelegram, telegramInitData, telegramStartParam } from './mini-app'

const INIT_DATA = 'auth_date=1&start_param=abc&hash=' + 'a'.repeat(64)
const HASH = `#tgWebAppData=${encodeURIComponent(INIT_DATA)}&tgWebAppVersion=8.0&tgWebAppPlatform=android`

const scriptTag = (): HTMLScriptElement | null =>
  document.head.querySelector('script[src^="https://telegram.org/"]')

afterEach(() => {
  scriptTag()?.remove()
  delete (window as unknown as { Telegram?: unknown }).Telegram
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/')
  vi.useRealTimers()
})

describe('Скрипт Telegram', () => {
  it('В БРАУЗЕРЕ И ПРИЛОЖЕНИИ НЕ ГРУЗИТСЯ И ПЕРВЫЙ ЭКРАН НЕ ЖДЁТ', async () => {
    await loadTelegram()

    expect(scriptTag()).toBeNull()
    expect(insideTelegram()).toBe(false)
  })

  it('открыто Telegram — грузим и ждём его до первого экрана', async () => {
    window.history.replaceState(null, '', `/${HASH}`)
    const loaded = loadTelegram()
    const tag = scriptTag()

    expect(tag).not.toBeNull()
    ;(window as unknown as { Telegram?: unknown }).Telegram = { WebApp: { initData: 'из скрипта' } }
    tag?.dispatchEvent(new Event('load'))
    await loaded

    expect(telegramInitData()).toBe('из скрипта')
  })

  it('после перезагрузки данных в адресе нет — узнаём по памяти скрипта', async () => {
    window.sessionStorage.setItem('__telegram__initParams', '{}')
    const loaded = loadTelegram()

    expect(scriptTag()).not.toBeNull()
    scriptTag()?.dispatchEvent(new Event('load'))
    await loaded
  })

  it('TELEGRAM.ORG НЕДОСТУПЕН — ВХОД И ПРИГЛАШЕНИЕ ВСЁ РАВНО ИЗ АДРЕСА', async () => {
    window.history.replaceState(null, '', `/${HASH}`)
    const loaded = loadTelegram()
    scriptTag()?.dispatchEvent(new Event('error'))
    await loaded

    expect(telegramInitData()).toBe(INIT_DATA)
    expect(telegramStartParam()).toBe('abc')
  })

  it('молчит дольше четырёх секунд — показываем карту без него', async () => {
    vi.useFakeTimers()
    window.history.replaceState(null, '', `/${HASH}`)
    const loaded = loadTelegram()

    await vi.advanceTimersByTimeAsync(4_000)
    await expect(loaded).resolves.toBeUndefined()
  })
})
