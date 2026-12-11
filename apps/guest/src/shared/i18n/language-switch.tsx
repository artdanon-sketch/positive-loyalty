import type { ReactElement } from 'react'

import { LOCALES, type Locale } from './dictionaries'
import { useLocale, useSetLocale, useT } from './i18n-context'

/** Подпись — на самом языке и короткая: «ไทย» узнаёт таец, не умеющий читать «Thai». */
const LABEL: Readonly<Record<Locale, string>> = { ru: 'RU', en: 'EN', th: 'ไทย' }

/**
 * Переключатель RU / EN / ไทย — на входе и в шапке карты (круг 3, Б1).
 *
 * Экран меняется сразу; выбор запоминается на телефоне (`I18nProvider`).
 * `onPick` — для карты: там выбор уходит ещё и в профиль гостя, чтобы на этом
 * языке приходили сообщения заведений.
 */
export function LanguageSwitch({ onPick }: { onPick?: (locale: Locale) => void }): ReactElement {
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
            if (option === locale) {
              return
            }
            setLocale(option)
            onPick?.(option)
          }}
        >
          {LABEL[option]}
        </button>
      ))}
    </div>
  )
}
