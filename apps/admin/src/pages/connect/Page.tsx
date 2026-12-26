import type { OwnerCodeClaimed } from '@positive/contracts'
import { OWNER_CODE_LENGTH } from '@positive/contracts'
import { useEffect, useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'

import { ApiError, requestJson } from '../../shared/api/http'
import { useAuth } from '../../shared/auth/auth-context'
import { fill } from '../../shared/format/fill'
import { useT } from '../../shared/i18n'
import { LanguageSwitch } from '../../shared/ui/language-switch'
import { BackButton } from '../guests/components/back-button'
import { spaced } from './spaced'

const ASK_EVERY_MS = 2_000

/**
 * «Подключите все свои заведения» — `/connect` (26.12.2026). docs/02, раздел 1.4.5.
 *
 * Сюда ведут вход и переключатель заведений того, кто вошёл паролем. Код показывает
 * страница, открытая из POSik (`/connect-app`); подтверждают телефон там же, а не здесь:
 * код, выманенный у владельца, сам по себе ничего не открывает.
 */
export function ConnectPage(): ReactElement {
  const t = useT()
  const navigate = useNavigate()
  const { session, redeemOwnerCode } = useAuth()

  const [code, setCode] = useState('')
  const [claim, setClaim] = useState<OwnerCodeClaimed | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Ввели — ждём «Это мой телефон» на странице из POSik.
  useEffect(() => {
    if (claim === null) {
      return
    }

    let timer: number | undefined
    let isActive = true
    const again = (): void => {
      if (isActive) {
        timer = window.setTimeout(ask, ASK_EVERY_MS)
      }
    }
    const ask = (): void => {
      redeemOwnerCode(claim.claimToken)
        .then(again)
        .catch((cause: unknown) => {
          if (!isActive) {
            return
          }
          // Моргнула связь или сервер (5xx) — код ещё живёт, спрашиваем дальше.
          const isRefusal = cause instanceof ApiError && cause.status < 500
          if (!isRefusal && Date.now() < Date.parse(claim.expiresAt)) {
            again()
            return
          }
          setError(cause instanceof ApiError ? cause.message : t('login.error.network'))
          setClaim(null)
          setCode('')
        })
    }
    again()

    return () => {
      isActive = false
      window.clearTimeout(timer)
    }
  }, [claim, redeemOwnerCode, t])

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    setPending(true)
    setError(null)
    requestJson<OwnerCodeClaimed>('/auth/owner-app/claim', {
      method: 'POST',
      body: JSON.stringify({ code }),
    })
      .then(setClaim)
      .catch((cause: unknown) => {
        setError(cause instanceof ApiError ? cause.message : t('login.error.network'))
      })
      .finally(() => {
        setPending(false)
      })
  }

  return (
    <main className="connect">
      {session === null ? <LanguageSwitch /> : null}
      <BackButton
        label={t(session === null ? 'connect.toLogin' : 'nav.overview')}
        onBack={() => {
          void navigate(session === null ? '/login' : '/')
        }}
      />
      <h1 className="page__title">{t('connect.title')}</h1>

      {claim === null ? (
        <form className="connect__form" onSubmit={submit}>
          <ol className="checklist">
            {(['connect.step1', 'connect.step2', 'connect.step3'] as const).map((step, index) => (
              <li className="checklist__item" key={step}>
                <span className="checklist__number" aria-hidden="true">
                  {index + 1}
                </span>
                <span className="checklist__text">{t(step)}</span>
              </li>
            ))}
          </ol>
          <div className="field">
            <label className="field__label" htmlFor="owner-code">
              {t('connect.code')}
            </label>
            <input
              id="owner-code"
              className="field__input connect__code"
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-describedby="owner-code-hint"
              value={spaced(code)}
              onChange={(event) => {
                setCode(event.target.value.replace(/\D/g, '').slice(0, OWNER_CODE_LENGTH))
              }}
            />
          </div>
          {error === null ? null : (
            <p className="login__error" role="alert">
              {error}
            </p>
          )}
          <button
            className="button button--primary"
            type="submit"
            disabled={pending || code.length < OWNER_CODE_LENGTH}
          >
            {t(pending ? 'connect.pending' : 'connect.submit')}
          </button>
          <p className="field__hint" id="owner-code-hint">
            {t('connect.hint')}
          </p>
        </form>
      ) : (
        <div className="state" role="status">
          <p className="state__title">{t('connect.waiting')}</p>
          <p className="state__hint">
            {fill(t('connect.waitingHint'), { button: t('connectApp.allow') })}
          </p>
        </div>
      )}
    </main>
  )
}
