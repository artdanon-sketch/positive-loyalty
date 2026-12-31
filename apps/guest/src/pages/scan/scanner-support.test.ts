import { describe, expect, it } from 'vitest'

import { classifyScan } from './scanner-support'

const VENUE = '33333333-3333-4333-8333-333333333333'

describe('Сканер: что прочитали', () => {
  it('ссылка друга — приглашение с заведением и кодом', () => {
    expect(classifyScan(`https://card.example/?venue=${VENUE}&ref=7kq2mx4p`)).toEqual({
      kind: 'link',
      invite: { kind: 'referral', tenantId: VENUE, code: '7KQ2MX4P' },
    })
  })

  it('восемь знаков без путаных букв — код (регистр и пробелы не важны)', () => {
    expect(classifyScan(' k7mx p2qa ')).toEqual({ kind: 'code', code: 'K7MXP2QA' })
  })

  it('QR друга из «Показать QR» — то же приглашение', () => {
    expect(classifyScan(`https://t.me/positive_bot?startapp=${VENUE}_ref_7KQ2MX4P`)).toEqual({
      kind: 'link',
      invite: { kind: 'referral', tenantId: VENUE, code: '7KQ2MX4P' },
    })
    // QR друга с 23.12 ведёт в чат бота — тот же параметр в `start`.
    expect(classifyScan(`https://t.me/positive_bot?start=${VENUE}_ref_7KQ2MX4P`)).toEqual({
      kind: 'link',
      invite: { kind: 'referral', tenantId: VENUE, code: '7KQ2MX4P' },
    })
  })

  it('QR «Открыть на другом телефоне» — узнаём свой, а не «код не наш»', () => {
    expect(classifyScan('https://t.me/positive_bot?startapp')).toEqual({ kind: 'own' })
    expect(classifyScan(`${window.location.origin}/`)).toEqual({ kind: 'own' })
    expect(classifyScan('https://t.me/durov')).toEqual({ kind: 'unknown' })
  })

  it('чужой QR — «не наш код», а не молчание', () => {
    expect(classifyScan('WIFI:S:guest;;')).toEqual({ kind: 'unknown' })
    expect(classifyScan('K7MXP2Q0')).toEqual({ kind: 'unknown' })
  })
  it('QR сайта «подключить карту к заказу» — заявка, а не «код не наш»', () => {
    const code = 'AbCdEfGhIjKlMnOpQr_-12'
    expect(classifyScan(`https://positive-guest.pages.dev/l/${code}`)).toEqual({
      kind: 'site',
      code,
    })
    expect(classifyScan('https://positive-guest.pages.dev/l/short')).toEqual({ kind: 'unknown' })
  })
})
