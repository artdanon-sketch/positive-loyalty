import { describe, expect, it } from 'vitest'

import en from './locales/en.json'
import ru from './locales/ru.json'
import th from './locales/th.json'

/** Владелец 25.12.2026: программа лояльности называется BonusOK, «POSitive» — это касса. */
describe('Имя программы у гостя', () => {
  it.each(Object.entries({ ru, en, th }))('%s: BonusOK, старого имени нет', (_locale, texts) => {
    expect(texts['app.name']).toBe('BonusOK')
    expect(texts['card.brand']).toBe('BonusOK')

    // Кассу гостю не называем вовсе, поэтому запрет без исключений.
    const old = Object.entries(texts).filter(([, text]) => /positive|позитив/i.test(text))
    expect(old).toEqual([])
  })
})
