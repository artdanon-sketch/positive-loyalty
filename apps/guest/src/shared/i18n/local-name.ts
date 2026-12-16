import type { Locale } from './dictionaries'

const CYRILLIC = /\p{Script=Cyrillic}/u
const THAI = /\p{Script=Thai}/u

const speaks: Readonly<Record<Locale, (part: string) => boolean>> = {
  ru: (part) => CYRILLIC.test(part),
  th: (part) => THAI.test(part),
  en: (part) => !CYRILLIC.test(part) && !THAI.test(part),
}

/**
 * «Американо | Americano» → название на языке гостя. Заведения пишут оба через черту — так
 * приходит меню из кассы, а гостю черта ни о чём не говорит (владелец, снимок 16.12.2026).
 * Нужного языка нет — английское, нет и его — первое.
 */
export function localName(name: string, locale: Locale): string {
  const parts = name
    .split('|')
    .map((part) => part.trim())
    .filter((part) => part !== '')

  return parts.find(speaks[locale]) ?? parts.find(speaks.en) ?? parts[0] ?? name
}
