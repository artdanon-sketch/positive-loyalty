import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'

import { env } from '../../shared/config/env'
import { fetchServerLogins } from '../../shared/api/server-logins'
import type { ServerLogins } from '../../shared/api/server-logins'
import { isNativeApp } from '../../shared/config/platform'
import { useT } from '../../shared/i18n/i18n-context'
import { isNativeGoogleAvailable } from '../../shared/native/google-sign-in'

import { GoogleButton } from './GoogleButton'
import { NativeGoogleButton } from './NativeGoogleButton'
import { TelegramButton } from './TelegramButton'

/**
 * Блок «войти через аккаунт»: разделитель и все кнопки под ним.
 *
 * ЗАЧЕМ ОТДЕЛЬНЫЙ КОМПОНЕНТ. Разделитель «или» должен появляться ровно тогда,
 * когда под ним есть хоть одна кнопка. Пока способ входа был один, условие
 * жило внутри самой кнопки — и это было правильно. Со вторым способом условие
 * стало общим, а общее условие обязано жить в одном месте: две копии
 * разъедутся ровно в тот момент, когда что-то пойдёт не так. Один раз это уже
 * случилось — на боевой странице висело «или», под которым не было ничего.
 *
 * ЧТО РЕШАЕТ, ПОКАЗЫВАТЬ ЛИ КНОПКУ. Спрашиваем сервер. Кнопка входа без
 * серверной половины бесполезна: сервер, у которого нет ключа, отвергнет
 * любую попытку. У Google условие двойное — ключ нужен и серверу (проверить
 * токен), и сборке страницы (нарисовать кнопку). Не хватает любой половины —
 * кнопки нет: показать заведомо нерабочую хуже, чем не показать.
 */

interface Props {
  /** Токен от Google. Проверяет его сервер, не мы. */
  readonly onGoogleToken: (idToken: string) => void
  readonly disabled: boolean
  /** Поля телефона над кнопками нет — разделителю «или» нечего разделять. */
  readonly alone?: boolean
}

export function SocialSection({
  onGoogleToken,
  disabled,
  alone = false,
}: Props): ReactElement | null {
  const t = useT()
  const [logins, setLogins] = useState<ServerLogins | null>(null)

  useEffect(() => {
    let alive = true

    void fetchServerLogins().then((result) => {
      if (alive) {
        setLogins(result)
      }
    })

    return () => {
      alive = false
    }
  }, [])

  // Пока сервер не ответил, не показываем ничего. Мигнуть кнопкой и убрать её
  // хуже, чем показать на полсекунды позже: палец уже летит к экрану.
  if (logins === null) {
    return null
  }

  // В приложении на телефоне веб-кнопка Google не работает (22.11.2026):
  // страница там живёт на https://localhost, Google отвечает «origin_mismatch»,
  // а окно входа уходит в Chrome и вернуть токен не может. Там — родной вход
  // (Credential Manager, NativeGoogleButton), если он есть в этой сборке APK;
  // в старом APK модуля нет, и кнопки нет вовсе.
  const clientId = env.VITE_GOOGLE_CLIENT_ID ?? ''
  const native = isNativeApp()
  const google = logins.google && clientId !== '' && (!native || isNativeGoogleAvailable())
  const telegram = logins.telegram

  if (!google && !telegram) {
    return null
  }

  return (
    <>
      {alone ? null : (
        <div className="signin__divider">
          <span>{t('signin.or')}</span>
        </div>
      )}

      {google && native ? (
        <NativeGoogleButton clientId={clientId} onToken={onGoogleToken} disabled={disabled} />
      ) : null}
      {google && !native ? <GoogleButton onToken={onGoogleToken} disabled={disabled} /> : null}
      {telegram ? <TelegramButton disabled={disabled} /> : null}
    </>
  )
}
