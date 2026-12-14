import { describe, expect, it } from 'vitest'

import { OrderLinkSettings, OrderUrl, orderUrlOf } from './order-link.js'

describe('OrderUrl — адрес кнопки «Заказать»', () => {
  it.each(['https://kefir.asia', 'https://thainuki.asia/menu?lang=ru', ' https://kefir.asia/ '])(
    'принимает %s',
    (url) => {
      expect(OrderUrl.safeParse(url).success).toBe(true)
    },
  )

  it.each([
    'http://kefir.asia',
    'javascript:alert(1)',
    'https://localhost',
    'https://10.0.0.1/',
    'https://kefir.asia@evil.example/',
    'https://user:pass@kefir.asia/',
    'kefir.asia',
    `https://kefir.asia/${'a'.repeat(300)}`,
  ])('отвергает %s', (url) => {
    expect(OrderUrl.safeParse(url).success).toBe(false)
  })

  it('настройка строгая: лишнее поле — отказ, null — кнопки нет', () => {
    expect(OrderLinkSettings.safeParse({ url: null }).success).toBe(true)
    expect(OrderLinkSettings.safeParse({ url: null, mode: 'BUILTIN' }).success).toBe(false)
  })

  it('orderUrlOf: только EXTERNAL_LINK и только годный адрес', () => {
    expect(orderUrlOf({ mode: 'EXTERNAL_LINK', url: 'https://kefir.asia' })).toBe(
      'https://kefir.asia',
    )
    expect(orderUrlOf({ mode: 'EXTERNAL_LINK' })).toBeNull()
    expect(orderUrlOf({ mode: 'OFF', url: 'https://kefir.asia' })).toBeNull()
    expect(orderUrlOf({ mode: 'EXTERNAL_LINK', url: 'http://kefir.asia' })).toBeNull()
  })
})
