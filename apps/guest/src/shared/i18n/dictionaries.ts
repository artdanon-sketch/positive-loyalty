/**
 * Минимальный словарный i18n гостевого приложения.
 *
 * Форма ровно та же, что у бэк-офиса (`apps/admin/src/shared/i18n`): плоские ключи
 * по смыслу (`card.empty.title`), тип ключей выведен из ru.json — забытый перевод
 * в en.json или th.json ловит компилятор, а не гость на кассе.
 *
 * Библиотеку сознательно не тянем: чисел с падежами в интерфейсе нет — строки
 * построены как «Визитов: 4», а не «4 визита».
 */
import en from './locales/en.json'
import ru from './locales/ru.json'
import th from './locales/th.json'

export const LOCALES = ['ru', 'en', 'th'] as const

export type Locale = (typeof LOCALES)[number]

/** Ключи выводятся из русского словаря: он — источник правды. */
export type TranslationKey = keyof typeof ru

/**
 * Язык, если ни выбора, ни подходящего языка телефона нет (круг 3, Б1).
 * Английский, а не русский: карту открывают и тайцы, и туристы со всего света,
 * а английский прочтёт любой из них.
 */
export const DEFAULT_LOCALE: Locale = 'en'

export const LOCALE_STORAGE_KEY = 'positive.guest.locale'

export const dictionaries: Record<Locale, Record<TranslationKey, string>> = { ru, en, th }

export function isLocale(value: string | null | undefined): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}

/** Выбор, сделанный на этом телефоне; null — гость ещё не выбирал. */
export function getStoredLocale(): Locale | null {
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY)
    return isLocale(stored) ? stored : null
  } catch {
    // Приватный режим Safari запрещает localStorage — это не повод падать.
    return null
  }
}

/** Первый язык телефона, который карта знает: «th-TH» → th, «en-AU» → en. */
export function localeFromDevice(languages: readonly string[]): Locale | null {
  for (const tag of languages) {
    const base = tag.toLowerCase().split('-')[0]
    if (isLocale(base)) {
      return base
    }
  }

  return null
}

/**
 * Начальный язык: выбор на этом телефоне → язык телефона → английский.
 *
 * Выбор гостя важнее языка телефона: телефон у туриста бывает куплен в другой
 * стране, а нажатое «RU» должно переживать перезагрузку.
 */
export function getInitialLocale(): Locale {
  const device =
    typeof navigator === 'undefined'
      ? null
      : localeFromDevice(
          navigator.languages.length > 0 ? navigator.languages : [navigator.language],
        )

  return getStoredLocale() ?? device ?? DEFAULT_LOCALE
}

/** Перевод вне React-дерева: тесты, заголовки документа, ошибки в сервисах. */
export function t(key: TranslationKey, locale: Locale = DEFAULT_LOCALE): string {
  return dictionaries[locale][key]
}
