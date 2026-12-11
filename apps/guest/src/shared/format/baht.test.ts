import { describe, expect, it } from 'vitest'

import { localeFromDevice } from '../i18n/dictionaries'
import { formatBaht, formatPercent } from './baht'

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
})
