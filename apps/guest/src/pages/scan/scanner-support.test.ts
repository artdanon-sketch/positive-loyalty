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

  it('чужой QR — «не наш код», а не молчание', () => {
    expect(classifyScan('WIFI:S:guest;;')).toEqual({ kind: 'unknown' })
    expect(classifyScan('K7MXP2Q0')).toEqual({ kind: 'unknown' })
  })
})
