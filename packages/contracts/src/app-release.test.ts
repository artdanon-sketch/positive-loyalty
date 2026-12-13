import { describe, expect, it } from 'vitest'

import { AppReleaseResponse, shouldOfferUpdate } from './app-release.js'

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
