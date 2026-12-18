import { afterEach, describe, expect, it, vi } from 'vitest'

import { isNativeApp } from '../../shared/config/platform'

import { canLocate } from './use-near'

vi.mock('../../shared/config/platform', () => ({ isNativeApp: vi.fn(() => false) }))

describe('«Показать рядом»: где можно', () => {
  afterEach(() => {
    vi.mocked(isNativeApp).mockReturnValue(false)
    Reflect.deleteProperty(navigator, 'geolocation')
  })

  it('В APK КНОПКИ НЕТ, В БРАУЗЕРЕ — ЕСТЬ', () => {
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {} })
    expect(canLocate()).toBe(true)
    vi.mocked(isNativeApp).mockReturnValue(true)
    expect(canLocate()).toBe(false)
  })

  it('браузер без геолокации — тоже нет', () => {
    expect(canLocate()).toBe(false)
  })
})
