import { describe, expect, it } from 'vitest'

import { classifyScan } from './scanner-support'

describe('Сканер: что прочитали', () => {
  it('ссылку заведения или приглашения запоминает и ведёт на карту', () => {
    expect(classifyScan('https://card.example/?venue=x&src=y', () => true)).toEqual({
      kind: 'link',
    })
  })

  it('восемь знаков без путаных букв — код (регистр и пробелы не важны)', () => {
    expect(classifyScan(' k7mx p2qa ', () => false)).toEqual({ kind: 'code', code: 'K7MXP2QA' })
  })

  it('чужой QR — «не наш код», а не молчание', () => {
    expect(classifyScan('WIFI:S:guest;;', () => false)).toEqual({ kind: 'unknown' })
    expect(classifyScan('K7MXP2Q0', () => false)).toEqual({ kind: 'unknown' })
  })
})
