import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { ReactElement } from 'react'

import { ApiError } from '../../shared/api/api-client'
import { useServerLogins } from '../../shared/api/server-logins'
import { env } from '../../shared/config/env'
import { isNativeApp } from '../../shared/config/platform'
import { useT } from '../../shared/i18n/i18n-context'
import { googleWorksHere } from '../../shared/native/google-available'
import { useSession } from '../../shared/session/session-context'

import { GoogleButton } from './GoogleButton'
import { NativeGoogleButton } from './NativeGoogleButton'
import type { OpenWays, OpenWaysState } from './open-ways'
import { PhoneForm } from './phone-form'
import { TelegramButton } from './TelegramButton'

/**
 * Кнопки первого экрана: одна главная, под ней — чем ещё можно войти.
 *
 * ГЛАВНАЯ В БРАУЗЕРЕ ОТКРЫВАЕТ КАРТУ В TELEGRAM, а не ведёт через бота: там гостя узнают без
 * единого вопроса. Через бота («Запустить» → «Это я») входит тот, кто хочет остаться здесь, —
 * и приложение, которому открыть карту в Telegram значило бы потерять гостя.
 *
 * ЧТО ПОКАЗЫВАТЬ, РЕШАЕТ СЕРВЕР (`/health`): кнопка без серверной половины бесполезна. Главной
 * кнопки нет (бот не настроен) — остальные способы сразу на виду, а не под «Нет Telegram?».
 */
export function SignInWays({
  open,
  invited,
  telegramLabel,
}: {
  readonly open: OpenWaysState
  readonly invited: boolean
  readonly telegramLabel: string
}): ReactElement {
  const t = useT()
  const server = useServerLogins()
  const [more, setMore] = useState(false)
  const { telegramUrl, android } = open
  const logins = server.data

  if (logins === undefined && telegramUrl === null) {
    // Пока сервер не ответил, кнопок не показываем: мигнуть и убрать хуже, чем показать на
    // полсекунды позже, — палец уже летит к экрану. Место под них занято.
    return server.isError && !open.loading ? (
      <Offline />
    ) : (
      <div className="gate__ways gate__ways--waiting" />
    )
  }
  if (open.loading) {
    return <div className="gate__ways gate__ways--waiting" />
  }

  const telegram = logins?.telegram === true
  const phone = logins?.phone === true
  const google = logins?.google === true && googleWorksHere()
  // Открыть карту прямо в Telegram нельзя — главной становится кнопка входа через бота.
  const botIsMain = telegramUrl === null && telegram
  const botIsExtra = telegramUrl !== null && telegram
  // Без ссылки Google виден сразу (макет 2); по ссылке — за «Нет Telegram?», чтобы подарок
  // и одна кнопка не спорили со списком.
  const googleAside = google && invited && telegramUrl !== null
  // Нет ссылки в Telegram — прятать остальное не за чем.
  const expanded = more || telegramUrl === null
  const hidden = !expanded && (googleAside || botIsExtra || phone)

  return (
    <div className="gate__ways">
      {telegramUrl !== null ? (
        <>
          <a className="signin__telegram gate__main" href={telegramUrl} rel="noreferrer">
            <TelegramGlyph />
            {telegramLabel}
          </a>
          <p className="gate__note">{t('gate.note')}</p>
        </>
      ) : botIsMain ? (
        <TelegramButton disabled={false} />
      ) : null}

      {google && (!googleAside || expanded) ? <GoogleWay /> : null}
      {expanded && botIsExtra ? <TelegramButton disabled={false} stay /> : null}
      {expanded && phone ? <PhoneForm /> : null}

      <MoreWays
        android={android}
        hasMore={hidden}
        invited={invited}
        onMore={() => {
          setMore(true)
        }}
      />
    </div>
  )
}

/** Сервер не ответил: причина и кнопка. Вернётся связь — спросим и сами. */
function Offline(): ReactElement {
  const t = useT()
  const client = useQueryClient()

  return (
    <div className="gate__ways">
      <p className="gate__note" role="alert">
        {t('signin.error.network')}
      </p>
      <div className="gate__more">
        <button
          className="gate__way"
          type="button"
          onClick={() => {
            // Всё, что есть на экране: без связи не пришли и заведение, и подарок.
            void client.refetchQueries({ type: 'active' })
          }}
        >
          {t('card.error.retry')}
        </button>
      </div>
    </div>
  )
}

function GoogleWay(): ReactElement {
  const t = useT()
  const { signInWithGoogle } = useSession()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const onToken = (idToken: string): void => {
    setPending(true)
    setError(null)

    void signInWithGoogle(idToken).catch((cause: unknown) => {
      setError(cause instanceof ApiError ? cause.message : t('signin.error.network'))
      setPending(false)
    })
  }

  return (
    <>
      {isNativeApp() ? (
        <NativeGoogleButton
          clientId={env.VITE_GOOGLE_CLIENT_ID ?? ''}
          disabled={pending}
          onToken={onToken}
        />
      ) : (
        <GoogleButton disabled={pending} onToken={onToken} />
      )}
      {error === null ? null : (
        <p className="signin__error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}

/**
 * Ряд спокойных кнопок под главной. Владелец 16.12.2026: «с чуть более заметной ссылкой на
 * приложение». Про Android — только на Android: на iPhone ставить нечего.
 */
function MoreWays({
  android,
  hasMore,
  invited,
  onMore,
}: {
  readonly android: OpenWays['android']
  /** Есть способы, спрятанные за «Нет Telegram?». */
  readonly hasMore: boolean
  readonly invited: boolean
  readonly onMore: () => void
}): ReactElement | null {
  const t = useT()
  const [appTried, setAppTried] = useState(false)

  if (android === null && !hasMore) {
    return null
  }

  return (
    <>
      <div className="gate__more">
        {hasMore ? (
          <button className="gate__way" type="button" onClick={onMore}>
            {t('gate.noTelegram')}
          </button>
        ) : null}
        {android === null ? null : (
          <a
            className="gate__way"
            href={android.openUrl}
            onClick={() => {
              setAppTried(true)
            }}
          >
            {t('open.app')}
          </a>
        )}
      </div>
      {android !== null && appTried ? (
        <p className="gate__note" role="status">
          {t(invited ? 'open.appAgain' : 'open.appAgainPlain')}{' '}
          <a href={android.apkUrl}>{t('open.appDownload')}</a>
        </p>
      ) : null}
    </>
  )
}

function TelegramGlyph(): ReactElement {
  return (
    <svg className="gate__glyph" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M21.5 4.3 2.9 11.5c-.9.4-.9 1.6.1 1.9l4.6 1.4 1.8 5.4c.2.7 1.1.9 1.6.4l2.6-2.4 4.7 3.4c.6.4 1.4.1 1.6-.6L23 5.6c.2-.9-.7-1.6-1.5-1.3zM9.3 14.6l8.6-6.3-6.8 7.6-.4 3z"
        fill="currentColor"
      />
    </svg>
  )
}
