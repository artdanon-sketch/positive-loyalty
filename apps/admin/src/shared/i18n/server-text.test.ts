import { describe, expect, it } from 'vitest'

import { applyLocale } from './index'
import texts from './locales/server-texts.json'
import { storedReason, serverText } from './server-text'

describe('Слова сервера', () => {
  it('русскому экрану — как прислал сервер', () => {
    expect(serverText('Гость не найден', 'NOT_FOUND', 404)).toBe('Гость не найден')
  })

  it('на другом языке: сам текст, с числами внутри, затем код, затем общий ответ', () => {
    applyLocale('en')
    expect(serverText('Гость не найден', 'NOT_FOUND', 404)).toBe(texts['Гость не найден'].en)
    expect(serverText('Нужен чек от 800 ฿ — сейчас 120.50 ฿', 'MIN_CHECK')).toBe(
      'Needs a receipt from 800 ฿, now 120.50 ฿',
    )
    expect(serverText('Услуг не больше 200', 'TOO_MANY_SERVICES', 400)).toBe(
      'No more than 200 services.',
    )
    expect(serverText('Новая фраза про окно', 'VOID_WINDOW_EXPIRED', 409)).toBe(
      texts.VOID_WINDOW_EXPIRED.en,
    )
    expect(serverText('Internal server error', 'UNKNOWN', 500)).toBe(texts.INTERNAL_ERROR.en)
    expect(serverText('Совсем новая фраза', 'BRAND_NEW', 409)).toContain('BRAND_NEW')
  })

  it('причина застрявшего чека — на языке того, кто читает, а незнакомая — как есть', () => {
    applyLocale('en')
    expect(storedReason('Гость не найден')).toBe(texts['Гость не найден'].en)
    expect(storedReason('Failed to fetch')).toBe('Failed to fetch')
    applyLocale('ru')
    expect(storedReason('Гость не найден')).toBe('Гость не найден')
  })

  it('В ПЕРЕВОДАХ НЕТ КИРИЛЛИЦЫ, ПОДСТАНОВКИ — ТОЛЬКО ТЕ, ЧТО ЕСТЬ В КЛЮЧЕ', () => {
    for (const [key, { en, th }] of Object.entries(texts)) {
      expect(en + th, key).not.toMatch(/\p{Script=Cyrillic}/u)
      for (const hole of (en + th).match(/\{\w+\}/g) ?? []) {
        expect(key === 'OTHER' ? '{code}' : key).toContain(hole)
      }
    }
  })
})
