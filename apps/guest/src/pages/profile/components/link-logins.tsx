import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { ReactElement } from 'react'
import {
  GuestLinkLoginResult,
  TelegramLoginStartResult,
  type GuestLoginMethod,
  type TelegramLoginState,
} from '@positive/contracts'

import { ApiError } from '../../../shared/api/api-client'
import { fetchServerLogins } from '../../../shared/api/server-logins'
import { env } from '../../../shared/config/env'
import { isNativeApp } from '../../../shared/config/platform'
import { useT } from '../../../shared/i18n/i18n-context'
import { googleWorksHere } from '../../../shared/native/google-available'
import { useSession } from '../../../shared/session/session-context'
import { LOGINS_QUERY_KEY } from '../../card/hooks'
import { GoogleButton } from '../../signin/GoogleButton'
import { NativeGoogleButton } from '../../signin/NativeGoogleButton'
import { TelegramButton } from '../../signin/TelegramButton'

/**
 * «Подключить Telegram» и «Подключить Google» — чтобы приложение, Telegram и браузер
 * открывали одну карту. docs/02, раздел 1.3.2.
 *
 * Без этого вошедший через Google и открывший мини-приложение получал вторую карту с
 * отдельными баллами: почты Telegram не даёт, узнать в нём того же человека не по чему.
 */
export function LinkLogins({
  methods,
  telegramOnly = false,
}: {
  readonly methods: readonly GuestLoginMethod[]
  /** На листе «Открыть на другом телефоне»: там нужен именно Telegram. */
  readonly telegramOnly?: boolean
}): ReactElement | null {
  const t = useT()
  const { authPost } = useSession()
  const client = useQueryClient()
  const server = useQuery({
    queryKey: ['server-logins'],
    queryFn: fetchServerLogins,
    staleTime: Infinity,
  })
  const [refusal, setRefusal] = useState<string | null>(null)
  // Новый отказ — новая кнопка: иначе рядом с причиной висело бы «ссылка устарела».
  const [refusals, setRefusals] = useState(0)

  const telegram = server.data?.telegram === true && !methods.includes('TELEGRAM')
  const google =
    !telegramOnly &&
    server.data?.google === true &&
    googleWorksHere() &&
    !methods.includes('GOOGLE')

  if (!telegram && !google) {
    return null
  }

  const refuse = (message: string): void => {
    setRefusal(message)
    setRefusals((count) => count + 1)
  }

  const link = async (path: string, body: object): Promise<TelegramLoginState> => {
    try {
      const { state } = await authPost(path, body, GuestLinkLoginResult)
      if (state === 'READY') {
        await client.invalidateQueries({ queryKey: LOGINS_QUERY_KEY })
      }
      return state
    } catch (error) {
      // Отказ сервера повтором не лечится; обрыв связи пробросим — опрос бота повторит сам.
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        refuse(
          t(
            error.code === 'CURRENT_CARD_EMPTY'
              ? 'profile.link.switch'
              : error.status === 409
                ? 'profile.link.taken'
                : 'profile.link.failed',
          ),
        )
        return 'EXPIRED'
      }
      throw error
    }
  }

  const onGoogle = (idToken: string): void => {
    setRefusal(null)
    link('/guest/logins/google', { idToken }).catch(() => {
      refuse(t('profile.link.failed'))
    })
  }

  return (
    <div className="logins__link">
      {telegramOnly ? null : <p className="logins__hint">{t('profile.link.hint')}</p>}
      {refusal === null ? null : (
        <p className="signin__error" role="alert">
          {refusal}
        </p>
      )}
      {telegram ? (
        <TelegramButton
          key={refusals}
          disabled={false}
          link={{
            label: t('profile.link.telegram'),
            start: () => {
              setRefusal(null)
              return authPost('/guest/logins/telegram/start', {}, TelegramLoginStartResult)
            },
            poll: (requestId, claimSecret) =>
              link('/guest/logins/telegram', { requestId, claimSecret }),
          }}
        />
      ) : null}
      {google && isNativeApp() ? (
        <NativeGoogleButton
          clientId={env.VITE_GOOGLE_CLIENT_ID ?? ''}
          disabled={false}
          onToken={onGoogle}
        />
      ) : null}
      {google && !isNativeApp() ? <GoogleButton disabled={false} onToken={onGoogle} /> : null}
    </div>
  )
}
