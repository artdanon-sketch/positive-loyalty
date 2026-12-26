/**
 * Минимальный словарный i18n бэк-офиса.
 *
 * Библиотеку сознательно не тянем: словарь плоский, ключи по смыслу
 * (`overview.feed.empty`), тип ключей выводится из ru.json — забытый перевод
 * в en.json или th.json ловит компилятор, а не тестировщик.
 *
 * Плюрализация — на `Intl.PluralRules`, который есть в каждом браузере
 * (docs/04, раздел 7: «в русском три формы, в тайском одна»). Библиотеку ICU
 * не тянем: она весит больше пятидесяти килобайт, а нужна здесь ровно одна
 * её возможность — выбрать форму слова по числу. Правила языков живут
 * в самом движке и обновляются вместе с ним.
 */
import { createContext, createElement, useCallback, useContext, useMemo, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'

import en from './locales/en.json'
import ru from './locales/ru.json'
import th from './locales/th.json'

export const LOCALES = ['ru', 'en', 'th'] as const

export type Locale = (typeof LOCALES)[number]

/** Ключи выводятся из русского словаря: он — источник правды. */
export type TranslationKey = keyof typeof ru

/** Язык исходных текстов. Для людей, чей язык мы не знаем, — `FALLBACK_LOCALE`. */
export const DEFAULT_LOCALE: Locale = 'ru'

/** Ни выбора, ни знакомого языка устройства: английский прочтёт и таец, и приезжий. */
const FALLBACK_LOCALE: Locale = 'en'

export const LOCALE_STORAGE_KEY = 'positive.admin.locale'

const dictionaries: Record<Locale, Record<TranslationKey, string>> = { ru, en, th }

function isLocale(value: string | null | undefined): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}

function storedLocale(): Locale | null {
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY)
    return isLocale(stored) ? stored : null
  } catch {
    // Приватный режим Safari запрещает localStorage — это не повод падать.
    return null
  }
}

/** Выбор на этом устройстве → первый знакомый язык устройства → английский. */
export function getInitialLocale(): Locale {
  const device = navigator.languages
    .map((tag) => tag.toLowerCase().split('-')[0])
    .find((base) => isLocale(base))

  return storedLocale() ?? device ?? FALLBACK_LOCALE
}

/**
 * Язык экрана для кода вне React: числа и даты (`shared/format`), тексты отказов сервера.
 * Меняет его только `applyLocale`, поэтому с состоянием провайдера он не расходится.
 */
let active: Locale = DEFAULT_LOCALE

export const activeLocale = (): Locale => active

/** Язык — вне React: формат чисел, `lang` страницы и заголовок вкладки. */
export function applyLocale(locale: Locale): Locale {
  active = locale
  document.documentElement.setAttribute('lang', locale)
  document.title = dictionaries[locale]['app.title']
  return locale
}

/** Перевод вне React-дерева: тесты, заголовки документа, ошибки в сервисах. */
export function t(key: TranslationKey, locale: Locale = DEFAULT_LOCALE): string {
  return dictionaries[locale][key]
}

interface LanguageContextValue {
  readonly locale: Locale
  readonly setLocale: (locale: Locale) => void
}

const LanguageContext = createContext<LanguageContextValue | null>(null)

function useLanguage(): LanguageContextValue {
  const value = useContext(LanguageContext)
  if (value === null) {
    throw new Error('useLanguage вызван вне LanguageProvider')
  }
  return value
}

/** Текущий язык интерфейса. */
export function useLocale(): Locale {
  return useLanguage().locale
}

/** Смена языка интерфейса, с запоминанием выбора. */
export function useSetLocale(): (locale: Locale) => void {
  return useLanguage().setLocale
}

/**
 * Форма ключа для числа: `guests` → `guests.one` | `.few` | `.many` | `.other`.
 *
 * Категории берутся у `Intl.PluralRules`, поэтому русские три формы и тайская
 * одна получаются сами. Если нужной формы в словаре нет, откатываемся на
 * `.other`: недостающий перевод обязан показать текст, а не пустоту.
 */
export function pluralKey(base: string, count: number, locale: Locale): TranslationKey {
  const category = new Intl.PluralRules(locale).select(count)
  const exact = `${base}.${category}` as TranslationKey
  const fallback = `${base}.other` as TranslationKey

  return exact in dictionaries[locale] ? exact : fallback
}

/** Хук перевода с выбором формы по числу: `tp('advice.sleeping', 21)`. */
export function useTPlural(): (base: string, count: number) => string {
  const locale = useLocale()
  return useCallback(
    (base: string, count: number) => dictionaries[locale][pluralKey(base, count, locale)],
    [locale],
  )
}

/** Хук перевода: `const t = useT()` → `t('overview.title')`. */
export function useT(): (key: TranslationKey) => string {
  const locale = useLocale()
  return useCallback((key: TranslationKey) => dictionaries[locale][key], [locale])
}

export function LanguageProvider({ children }: { children: ReactNode }): ReactElement {
  const [locale, setLocaleState] = useState<Locale>(() => applyLocale(getInitialLocale()))

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(applyLocale(next))
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next)
    } catch {
      // Не смогли запомнить — интерфейс всё равно переключился.
    }
  }, [])

  const value = useMemo<LanguageContextValue>(() => ({ locale, setLocale }), [locale, setLocale])

  return createElement(LanguageContext.Provider, { value }, children)
}
