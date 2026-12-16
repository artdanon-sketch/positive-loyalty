import { createContext, useCallback, useContext, useMemo } from 'react'

import {
  formatBaht,
  formatBahtShort,
  formatDecimal,
  plural,
  formatDate,
  formatDateTime,
  formatPercent,
  formatPoints,
  pointsPlural,
} from '../format/baht'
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
  /** «604 ฿» без нулевых копеек — крупные цифры карты. */
  readonly bahtShort: (minor: number) => string
  /** «604» — баллы числом. */
  readonly pointsNumber: (minor: number) => string
  /** Слово при числе: «балл», «балла», «баллов». */
  readonly pointsUnit: (minor: number) => string
  /** «604 балла». */
  readonly points: (minor: number) => string
  readonly percent: (value: number) => string
  readonly date: (iso: string) => string
  /** 4.9 → «4,9». */
  readonly decimal: (value: number) => string
  /** «128 отзывов», «4 человека» — число со словом в нужной форме. */
  readonly count: (what: 'reviews' | 'people', n: number) => string
  /** «17 дек., 18:30» — по Пхукету, где бы ни был телефон. */
  readonly dateTime: (iso: string) => string
}

/** Числа и даты в формате текущего языка. */
export function useFormat(): Formatters {
  const locale = useLocale()
  return useMemo(() => {
    const unit = (minor: number): string =>
      dictionaries[locale][`points.unit.${pointsPlural(minor, locale)}` as const]
    return {
      baht: (minor) => formatBaht(minor, locale),
      bahtShort: (minor) => formatBahtShort(minor, locale),
      pointsNumber: (minor) => formatPoints(minor, locale),
      pointsUnit: unit,
      points: (minor) => `${formatPoints(minor, locale)} ${unit(minor)}`,
      percent: (value) => formatPercent(value, locale),
      decimal: (value) => formatDecimal(value, locale),
      count: (what, n) =>
        dictionaries[locale][`${what}.${plural(n, locale)}` as const].replace('{n}', String(n)),
      date: (iso) => formatDate(iso, locale),
      dateTime: (iso) => formatDateTime(iso, locale),
    }
  }, [locale])
}
