import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { claimWebPush, releaseWebPush } from './web-push'

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc'
const KEYS = { p256dh: 'p', auth: 'a' }

let unsubscribe: ReturnType<typeof vi.fn>

/** Браузер с подпиской, оставшейся от прежнего гостя; `null` — подписки нет. */
const browser = (subscription: object | null): void => {
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: () =>
        Promise.resolve({ pushManager: { getSubscription: () => Promise.resolve(subscription) } }),
    },
  })
}

beforeEach(() => {
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('Notification', { permission: 'granted' })
  unsubscribe = vi.fn(() => Promise.resolve(true))
  browser({
    endpoint: ENDPOINT,
    unsubscribe,
    toJSON: () => ({ endpoint: ENDPOINT, keys: KEYS }),
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

describe('Подписка браузера при смене гостя', () => {
  it('ВОШЁЛ ДРУГОЙ — подписка прежнего закрепляется за вошедшим', async () => {
    const authPost = vi.fn(() => Promise.resolve({ ok: true }))
    await claimWebPush(authPost as never)
    expect(authPost).toHaveBeenCalledExactlyOnceWith(
      '/guest/push/subscribe',
      { endpoint: ENDPOINT, keys: KEYS },
      expect.anything(),
    )
  })

  it('подписки в браузере нет — сама не появляется', async () => {
    browser(null)
    const authPost = vi.fn()
    await claimWebPush(authPost as never)
    await releaseWebPush(authPost as never)
    expect(authPost).not.toHaveBeenCalled()
  })

  it('ВЫШЕЛ — снята и на сервере, и в браузере', async () => {
    const authPost = vi.fn(() => Promise.resolve({ ok: true }))
    await releaseWebPush(authPost as never)
    expect(authPost).toHaveBeenCalledExactlyOnceWith(
      '/guest/push/unsubscribe',
      { endpoint: ENDPOINT },
      expect.anything(),
    )
    expect(unsubscribe).toHaveBeenCalledOnce()
  })

  it('ВЫШЕЛ БЕЗ СЕТИ — в браузере подписка всё равно снята', async () => {
    await releaseWebPush(() => Promise.reject(new Error('нет сети')))
    expect(unsubscribe).toHaveBeenCalledOnce()
  })

  it('сервер молчит — выход не дольше двух секунд', async () => {
    vi.useFakeTimers()
    const left = vi.fn()
    void releaseWebPush((() => new Promise(() => undefined)) as never).then(left)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(left).toHaveBeenCalledOnce()
  })
})
