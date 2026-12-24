import { afterEach, describe, expect, it } from 'vitest'

import { applyTelegramLook } from './telegram-look'

afterEach(() => {
  delete (globalThis as unknown as Record<string, unknown>)['Telegram']
  document.documentElement.removeAttribute('data-theme')
})

describe('вид внутри Telegram', () => {
  it('тёмный мессенджер карту не затемняет: без выбора гостя она светлая', () => {
    ;(globalThis as unknown as Record<string, unknown>)['Telegram'] = {
      WebApp: { initData: 'x', colorScheme: 'dark' },
    }
    document.documentElement.setAttribute('data-theme', 'light')

    applyTelegramLook()

    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
  })
})
