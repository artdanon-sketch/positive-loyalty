import { SPECIAL_TOKENS } from '@positive/contracts'
import { describe, expect, it } from 'vitest'

import en from './locales/en.json'
import ru from './locales/ru.json'
import th from './locales/th.json'

/** В спецпредложении русская подстановка называется по-русски: {когда} — это {when}. */
const english = new Map<string, string>(Object.values(SPECIAL_TOKENS))

const holes = (text: string): string[] =>
  [...new Set((text.match(/\{[^{}]+\}/g) ?? []).map((hole) => english.get(hole) ?? hole))].sort()

/** Лишний ключ компилятор пропускает, а потерянную подстановку не видит вовсе. */
describe.each(Object.entries({ en, th }))('Словарь %s', (_locale, texts) => {
  const source: Readonly<Record<string, string>> = ru
  const translated: Readonly<Record<string, string>> = texts

  it('ключи — те же, что в русском', () => {
    expect(Object.keys(translated).sort()).toEqual(Object.keys(source).sort())
  })

  it('подстановки — те же, пустых и русских строк нет', () => {
    const wrong = Object.entries(translated).filter(
      ([key, text]) =>
        text.trim() === '' ||
        /\p{Script=Cyrillic}/u.test(text) ||
        holes(text).join() !== holes(source[key] ?? '').join(),
    )

    expect(wrong).toEqual([])
  })
})
