import { describe, expect, it } from 'vitest'

import { localeFromDevice } from '../i18n/dictionaries'
import { formatBaht, formatBahtShort, formatPercent, formatPoints, pointsPlural } from './baht'

describe('Формат чисел по языку (круг 3, Б1)', () => {
  it('ru — «1 234,50 ฿», en и th — «฿1,234.50»', () => {
    expect(formatBaht(123_450, 'ru').replace(/\s/g, ' ')).toBe('1 234,50 ฿')
    expect(formatBaht(123_450, 'en')).toBe('฿1,234.50')
    expect(formatBaht(123_450, 'th')).toBe('฿1,234.50')
    expect(formatPercent(0.5, 'ru')).toBe('0,5')
    expect(formatPercent(0.5, 'th')).toBe('0.5')
  })

  it('язык телефона: первый знакомый тег, иначе null', () => {
    expect(localeFromDevice(['th-TH', 'en-US'])).toBe('th')
    expect(localeFromDevice(['de-DE', 'EN-gb'])).toBe('en')
    expect(localeFromDevice(['de-DE'])).toBeNull()
  })

  it('баллы — числом без валюты и без нулевой дроби; слово по правилам языка (вид A+C)', () => {
    expect(formatPoints(60_400, 'ru')).toBe('604')
    expect(formatPoints(30_175, 'ru')).toBe('301,75')
    expect(formatPoints(30_175, 'en')).toBe('301.75')
    expect(formatBahtShort(60_400, 'en')).toBe('฿604')
    expect(formatBahtShort(30_175, 'ru').replace(/\s/g, ' ')).toBe('301,75 ฿')
    // Дробная сумма, затем целая на том же языке: целая не наследует «,00».
    expect(formatBahtShort(13_265, 'ru').replace(/\s/g, ' ')).toBe('132,65 ฿')
    expect(formatBahtShort(20_300, 'ru').replace(/\s/g, ' ')).toBe('203 ฿')
    expect(formatBahtShort(20_300, 'en')).toBe('฿203')
    expect(formatBahtShort(13_265, 'en')).toBe('฿132.65')
    expect(pointsPlural(100, 'ru')).toBe('one')
    expect(pointsPlural(300, 'ru')).toBe('few')
    expect(pointsPlural(60_400, 'ru')).toBe('few')
    expect(pointsPlural(50_000, 'ru')).toBe('many')
    expect(pointsPlural(30_175, 'ru')).toBe('other')
    expect(pointsPlural(100, 'en')).toBe('one')
    expect(pointsPlural(100, 'th')).toBe('other')
  })
})
