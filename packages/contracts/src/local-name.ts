const CYRILLIC = /\p{Script=Cyrillic}/u
const THAI = /\p{Script=Thai}/u

const latin = (part: string): boolean => !CYRILLIC.test(part) && !THAI.test(part)

const speaks: Readonly<Record<string, (part: string) => boolean>> = {
  ru: (part) => CYRILLIC.test(part),
  th: (part) => THAI.test(part),
  en: latin,
}

/**
 * «Американо | Americano» → название на языке смотрящего. Заведения пишут оба через черту — так
 * приходит меню из кассы, а человеку черта ни о чём не говорит (владелец, снимок 16.12.2026).
 * Нужного языка нет — английское, нет и его — первое.
 */
export function localName(name: string, locale: string): string {
  const parts = name
    .split('|')
    .map((part) => part.trim())
    .filter((part) => part !== '')

  return parts.find(speaks[locale] ?? latin) ?? parts.find(latin) ?? parts[0] ?? name
}
