import type { ReactElement } from 'react'

import { LOCALES, useLocale, useSetLocale, useT } from '../i18n'
import type { Locale } from '../i18n'

/** Название — на самом языке: кассир ищет свой, а не перевод своего на чужой. */
const NAME: Readonly<Record<Locale, string>> = { ru: 'Русский', en: 'English', th: 'ไทย' }

/** Коротко — для шапки кассы. */
const SHORT: Readonly<Record<Locale, string>> = { ru: 'RU', en: 'EN', th: 'ไทย' }

/**
 * Выбор языка: на входе и рядом с видом и выходом. Меняет экран сразу, помнится на этом
 * устройстве (`LanguageProvider`): на одной стойке работают люди с разными языками.
 */
export function LanguageSwitch(): ReactElement {
  const t = useT()
  const locale = useLocale()
  const setLocale = useSetLocale()

  return (
    <div className="lang" role="radiogroup" aria-label={t('lang.label')}>
      {LOCALES.map((option) => (
        <button
          key={option}
          className="lang__option"
          type="button"
          role="radio"
          lang={option}
          aria-checked={option === locale}
          onClick={() => {
            setLocale(option)
          }}
        >
          {NAME[option]}
        </button>
      ))}
    </div>
  )
}

/**
 * То же в одну кнопку — для шапки кассы, где рядом заведение и имя кассира.
 * Системный список: на телефоне и планшете он крупный и понятен без перевода.
 */
export function LanguageSelect(): ReactElement {
  const t = useT()
  const locale = useLocale()
  const setLocale = useSetLocale()

  return (
    <span className="lang-select">
      <span aria-hidden="true">{SHORT[locale]}</span>
      <select
        aria-label={t('lang.label')}
        value={locale}
        onChange={(event) => {
          setLocale(event.target.value as Locale)
        }}
      >
        {LOCALES.map((option) => (
          <option key={option} value={option} lang={option}>
            {NAME[option]}
          </option>
        ))}
      </select>
    </span>
  )
}
