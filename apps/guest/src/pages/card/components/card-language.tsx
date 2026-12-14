import { useEffect, useRef } from 'react'
import type { ReactElement } from 'react'

import { getStoredLocale, isLocale } from '../../../shared/i18n/dictionaries'
import { useLocale, useSetLocale } from '../../../shared/i18n/i18n-context'
import { LanguageSwitch } from '../../../shared/i18n/language-switch'
import { useMe, useSaveProfile } from '../hooks'

/**
 * Язык в шапке карты (круг 3, Б1): экран меняется сразу, выбор уходит в профиль —
 * на нём приходят сообщения заведений.
 *
 * ЯЗЫК ПРОФИЛЯ НА НОВОМ ТЕЛЕФОНЕ. Если на этом телефоне гость язык ещё не выбирал,
 * карта берёт язык из профиля — кроме русского: русский стоит в базе по умолчанию
 * у всех, кто заведён до круга 3, и о выборе гостя не говорит. Иначе туриста с
 * английским телефоном при входе перебрасывало бы на русский.
 */
export function CardLanguage(): ReactElement {
  const me = useMe()
  const save = useSaveProfile()
  const locale = useLocale()
  const setLocale = useSetLocale()
  const adopted = useRef(false)

  const profileLocale = me.data?.locale
  useEffect(() => {
    if (adopted.current || profileLocale === undefined) {
      return
    }
    adopted.current = true
    if (
      getStoredLocale() === null &&
      profileLocale !== 'ru' &&
      isLocale(profileLocale) &&
      profileLocale !== locale
    ) {
      setLocale(profileLocale)
    }
  }, [profileLocale, locale, setLocale])

  return (
    <LanguageSwitch
      onPick={(next) => {
        // Профиль ещё не пришёл — сохраним только на телефоне; имя затирать нечем.
        if (me.data !== undefined) {
          save.mutate({ displayName: me.data.displayName, locale: next })
        }
      }}
    />
  )
}
