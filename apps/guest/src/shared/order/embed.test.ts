import { afterEach, describe, expect, it } from 'vitest'

import {
  embedOrigin,
  frameName,
  frameRefused,
  orderTarget,
  readSiteMessage,
  rememberRefusal,
  withPromo,
} from './embed'

const KEFIR = 'https://kefir.asia'

afterEach(() => {
  window.localStorage.clear()
})

describe('какой сайт показываем внутри', () => {
  it('только сайты со встроенным видом и только их главную', () => {
    expect(embedOrigin('https://kefir.asia/#lt=abc')).toBe(KEFIR)
    expect(embedOrigin('https://www.thainuki.asia')).toBe('https://thainuki.asia')
    for (const url of [
      'https://izba.example/',
      'http://kefir.asia/',
      'https://kefir.asia/admin',
      'https://kefir.asia.evil.com/',
      'не адрес',
    ]) {
      expect(embedOrigin(url)).toBeNull()
    }
  })

  it('отказ помнится час и только у этого сайта', () => {
    rememberRefusal(KEFIR)
    expect(frameRefused(KEFIR)).toBe(true)
    expect(frameRefused('https://thainuki.asia')).toBe(false)
    expect(frameRefused(KEFIR, Date.now() + 61 * 60_000)).toBe(false)
  })

  it('имя фрейма — язык и наш адрес', () => {
    expect(frameName('th', 'https://localhost')).toBe('positive-loyalty|th|https://localhost')
  })
})

describe('сообщения сайта', () => {
  const frame = {} as Window
  const read = (data: unknown, origin = KEFIR, source: Window | null = frame) =>
    readSiteMessage({ data, origin, source }, KEFIR, frame)

  it('верим только своему сайту из своего фрейма', () => {
    const ready = { tnSite: 1, type: 'ready', store: true }
    expect(read(ready)).toEqual({ type: 'ready', store: true, back: false })
    expect(read(ready, 'https://evil.example')).toBeNull()
    expect(read(ready, KEFIR, {} as Window)).toBeNull()
    expect(readSiteMessage({ data: ready, origin: KEFIR, source: null }, KEFIR, null)).toBeNull()
    expect(read({ type: 'ready', store: true })).toBeNull()
    expect(read('ready')).toBeNull()
    expect(read({ tnSite: 1, type: 'что-то новое' })).toBeNull()
  })

  it('наружу — только https без логина в адресе', () => {
    const open = (url: string) => read({ tnSite: 1, type: 'open', url, kind: 'pay' })
    expect(open('https://checkout.stripe.com/c/1')).toMatchObject({ kind: 'pay' })
    expect(open('javascript:alert(1)')).toBeNull()
    expect(open('http://bank.example')).toBeNull()
    expect(open('https://kefir.asia@evil.example/')).toBeNull()
  })
})

describe('что открыть', () => {
  it('в истории лежит чужое или ничего — экрана нет', () => {
    expect(withPromo(`${KEFIR}/#lt=abc`, 'SPRING20')).toBe(`${KEFIR}/?promo=SPRING20#lt=abc`)
    expect(withPromo(`${KEFIR}/#lt=abc`, undefined)).toBe(`${KEFIR}/#lt=abc`)
    const target = { url: `${KEFIR}/`, name: 'Kefir', venueId: null, orderNumber: null }
    expect(orderTarget(target)).toEqual(target)
    expect(orderTarget(null)).toBeNull()
    expect(orderTarget({ ...target, url: 'https://evil.example/' })).toBeNull()
  })
})
