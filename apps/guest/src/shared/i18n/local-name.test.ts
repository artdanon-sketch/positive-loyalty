import { describe, expect, it } from 'vitest'

import { localName } from './local-name'

describe('Название на языке гостя', () => {
  it('ЧЕРТЫ НЕТ НИ НА ОДНОМ ЯЗЫКЕ; НЕТ НУЖНОГО — АНГЛИЙСКОЕ, НЕТ И ЕГО — ПЕРВОЕ', () => {
    expect(localName('Американо | Americano', 'ru')).toBe('Американо')
    expect(localName('Американо | Americano', 'en')).toBe('Americano')
    expect(localName('Американо | Americano', 'th')).toBe('Americano')
    expect(localName('Американо|Americano|อเมริกาโน่', 'th')).toBe('อเมริกาโน่')
    expect(localName('Борщ', 'en')).toBe('Борщ')
    expect(localName('Espresso 0.3 l', 'ru')).toBe('Espresso 0.3 l')
    expect(localName(' | ', 'ru')).toBe(' | ')
  })
})
