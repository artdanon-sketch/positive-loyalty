import { describe, expect, it, vi } from 'vitest'

import {
  AppReleaseResponse,
  findAppUpdate,
  shouldOfferUpdate,
  WebReleaseResponse,
} from './app-release.js'

const valid = {
  app: 'guest',
  build: 42,
  apkUrl:
    'https://github.com/artdanon-sketch/positive-loyalty/releases/download/android-guest/positive-guest.apk',
} as const

describe('AppReleaseResponse', () => {
  it('принимает манифест из CI', () => {
    expect(AppReleaseResponse.parse(valid)).toEqual(valid)
  })

  it('отклоняет http-адрес файла', () => {
    expect(
      AppReleaseResponse.safeParse({ ...valid, apkUrl: 'http://example.com/a.apk' }).success,
    ).toBe(false)
  })

  it('отклоняет дробный и нулевой номер сборки', () => {
    expect(AppReleaseResponse.safeParse({ ...valid, build: 1.5 }).success).toBe(false)
    expect(AppReleaseResponse.safeParse({ ...valid, build: 0 }).success).toBe(false)
  })

  it('отклоняет чужое приложение и лишние поля', () => {
    expect(AppReleaseResponse.safeParse({ ...valid, app: 'ios' }).success).toBe(false)
    expect(AppReleaseResponse.safeParse({ ...valid, token: 'x' }).success).toBe(false)
  })
})

const web: WebReleaseResponse = {
  app: 'guest',
  build: 12,
  shell: 1,
  sha256: 'a'.repeat(64),
  signature: 'ab'.repeat(256),
  url: 'https://github.com/artdanon-sketch/positive-loyalty/releases/download/android-guest/positive-guest-web-12.zip',
}

describe('WebReleaseResponse', () => {
  it('принимает описание сборки из CI и отклоняет кривые сумму и подпись', () => {
    expect(WebReleaseResponse.parse(web)).toEqual(web)
    expect(WebReleaseResponse.safeParse({ ...web, sha256: 'a' }).success).toBe(false)
    expect(WebReleaseResponse.safeParse({ ...web, signature: 'abc' }).success).toBe(false)
    expect(WebReleaseResponse.safeParse({ ...web, url: 'http://x.y' }).success).toBe(false)
  })

  it('НОВОЕ ПОЛЕ НЕ ОСТАВЛЯЕТ СТОЯЩИЕ НА ТЕЛЕФОНАХ СБОРКИ БЕЗ ОБНОВЛЕНИЙ', () => {
    expect(WebReleaseResponse.parse({ ...web, notes: 'что нового' })).toEqual(web)
  })
})

describe('findAppUpdate', () => {
  const find = (over: Partial<Parameters<typeof findAppUpdate>[0]> = {}) =>
    findAppUpdate({
      installed: 10,
      shell: { shell: 1, failedBuild: 0 },
      fetchWeb: () => Promise.resolve(web),
      fetchApk: () => Promise.resolve({ ...valid, build: 12 }),
      ...over,
    })

  it('ЭКРАНЫ НОВЕЕ — ОБНОВЛЕНИЕ БЕЗ УСТАНОВКИ, ПРО APK НЕ СПРАШИВАЕМ', async () => {
    const fetchApk = vi.fn(() => Promise.resolve(null))

    expect(await find({ fetchApk })).toEqual({ kind: 'web', build: 12, release: web })
    expect(fetchApk).not.toHaveBeenCalled()
  })

  it('стоит та же сборка — ничего, даже если вышел и APK', async () => {
    expect(await find({ installed: 12 })).toBeNull()
  })

  it('экранам нужна новая оболочка — установка APK', async () => {
    const fetchWeb = () => Promise.resolve({ ...web, shell: 2 })

    expect(await find({ fetchWeb })).toEqual({ kind: 'apk', build: 12, apkUrl: valid.apkUrl })
    // APK ещё не выпустили — ставить нечего, молчим.
    expect(await find({ fetchWeb, fetchApk: () => Promise.resolve(null) })).toBeNull()
  })

  it('сборку, которая не запустилась, второй раз не предлагает', async () => {
    expect(await find({ shell: { shell: 1, failedBuild: 12 } })).toBeNull()
  })

  it('сервер про экраны не ответил — молчим, а не гоним за APK', async () => {
    expect(await find({ fetchWeb: () => Promise.resolve(null) })).toBeNull()
  })

  it('старая оболочка обновлять экраны не умеет — как раньше, APK', async () => {
    const fetchWeb = vi.fn(() => Promise.resolve(web))

    expect(await find({ shell: null, fetchWeb })).toMatchObject({ kind: 'apk', build: 12 })
    expect(await find({ shell: null, installed: 12 })).toBeNull()
    expect(fetchWeb).not.toHaveBeenCalled()
  })
})

describe('shouldOfferUpdate', () => {
  it('предлагает, когда на сервере сборка новее', () => {
    expect(shouldOfferUpdate(10, 11, null)).toBe(true)
  })

  it('молчит на той же и на более старой сборке', () => {
    expect(shouldOfferUpdate(11, 11, null)).toBe(false)
    expect(shouldOfferUpdate(12, 11, null)).toBe(false)
  })

  it('«Позже» прячет до следующей сборки, а не навсегда', () => {
    expect(shouldOfferUpdate(10, 11, 11)).toBe(false)
    expect(shouldOfferUpdate(10, 12, 11)).toBe(true)
  })

  it('сравнивает числа, а не строки: 10 новее 9', () => {
    expect(shouldOfferUpdate(9, 10, null)).toBe(true)
  })
})
