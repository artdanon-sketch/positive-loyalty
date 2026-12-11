import { createContext, useCallback, useContext, useMemo } from 'react'

import { formatBaht, formatDate, formatPercent } from '../format/baht'
import { dictionaries, type Locale, type TranslationKey } from './dictionaries'

export interface I18nValue {
  readonly locale: Locale
  readonly setLocale: (locale: Locale) => void
}

export const I18nContext = createContext<I18nValue | null>(null)

function useI18n(): I18nValue {
  const value = useContext(I18nContext)

  if (value === null) {
    throw new Error('Хук i18n вызван вне I18nProvider')
  }

  return value
}

/** Текущий язык интерфейса. */
export function useLocale(): Locale {
  return useI18n().locale
}

/** Смена языка интерфейса, с запоминанием выбора. */
export function useSetLocale(): (locale: Locale) => void {
  return useI18n().setLocale
}

/** Хук перевода: `const t = useT()` → `t('card.title')`. */
export function useT(): (key: TranslationKey) => string {
  const locale = useLocale()
  return useCallback((key: TranslationKey) => dictionaries[locale][key], [locale])
}

export interface Formatters {
  /** Сатанги → «120,00 ฿» / «฿120.00». */
  readonly baht: (minor: number) => string
  readonly percent: (value: number) => string
  readonly date: (iso: string) => string
}

/** Числа и даты в формате текущего языка. */
export function useFormat(): Formatters {
  const locale = useLocale()
  return useMemo(
    () => ({
      baht: (minor) => formatBaht(minor, locale),
      percent: (value) => formatPercent(value, locale),
      date: (iso) => formatDate(iso, locale),
    }),
    [locale],
  )
}
