import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { ApiError } from '../../shared/api/http'
import { useAuth } from '../../shared/auth/auth-context'
import { useT } from '../../shared/i18n'

/**
 * Вход из POSik без пароля (15.12.2026): кнопка «Бэк-офис лояльности» в POSik
 * открывает `/from-pos#ticket=…`, мы меняем билет на сессию и уходим на главную.
 *
 * Билет — в части адреса после `#`: она не уходит ни на сервер страниц, ни в
 * `Referer`. Из адресной строки и истории она стирается сразу после первого
 * рендера, а сам билет живёт минуту и гасится первым обменом — вкладка «назад»
 * его уже не повторит. Сервер: `apps/api/src/auth/pos-ticket.ts`.
 *
 * ПЕРВЫЙ РАЗ — ПАРОЛЬ. Человек POSitive ещё не связан с сотрудником этого
 * заведения — сервер отвечает `POS_TICKET_LINK_REQUIRED` с пропуском на
 * десять минут, и здесь же форма почты и пароля: после неё связка запомнена,
 * дальше кнопка пускает без пароля.
 */

const readTicket = (): string | null =>
  new URLSearchParams(window.location.hash.slice(1)).get('ticket')

export function PosSignInPage(): ReactElement {
  const t = useT()
  const auth = useAuth()
  const navigate = useNavigate()

  const [ticket] = useState(readTicket)
  const [error, setError] = useState<string | null>(null)
  /** Пропуск на привязку — пока он есть, показываем форму пароля. */
  const [linkToken, setLinkToken] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  // StrictMode запускает эффекты дважды; второй обмен того же билета — отказ «уже использован».
  const started = useRef(false)

  useEffect(() => {
    if (window.location.hash !== '') {
      // Состояние записи — React Router-а (idx, key): затирать его нельзя, только адрес.
      window.history.replaceState(window.history.state, '', window.location.pathname)
    }
  }, [])

  useEffect(() => {
    // Ждём восстановления прежней сессии: её обновление шло бы наперегонки с обменом.
    if (ticket === null || started.current || auth.status === 'restoring') {
      return
    }
    started.current = true

    auth
      .loginByTicket(ticket)
      .then(() => {
        void navigate('/', { replace: true })
      })
      .catch((cause: unknown) => {
        const pass = cause instanceof ApiError ? cause.details['linkToken'] : undefined
        if (cause instanceof ApiError && typeof pass === 'string') {
          setLinkToken(pass)
          return
        }
        setError(t(cause instanceof ApiError ? 'posSignIn.expired' : 'login.error.network'))
      })
  }, [auth, navigate, t, ticket])

  const submitLink = (event: FormEvent): void => {
    event.preventDefault()
    if (linkToken === null) {
      return
    }
    setPending(true)
    setError(null)
    void auth
      .loginByPosLink(linkToken, email.trim(), password)
      .then(() => {
        void navigate('/', { replace: true })
      })
      .catch((cause: unknown) => {
        // Пароль не подошёл, почта чужого заведения, пропуск истёк — текст сервера.
        setError(cause instanceof ApiError ? cause.message : t('login.error.network'))
      })
      .finally(() => {
        setPending(false)
      })
  }

  if (linkToken !== null) {
    return (
      <div className="login">
        <form className="login__card" onSubmit={submitLink}>
          <span className="app-header__mark" aria-hidden="true" />
          <h1 className="login__title">{t('posSignIn.title')}</h1>
          <p className="login__hint">{t('posSignIn.linkHint')}</p>

          <div className="login__field">
            <label className="login__label" htmlFor="link-email">
              {t('login.email')}
            </label>
            <input
              id="link-email"
              className="login__input"
              name="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value)
              }}
              required
            />
          </div>

          <div className="login__field">
            <label className="login__label" htmlFor="link-password">
              {t('login.password')}
            </label>
            <input
              id="link-password"
              className="login__input"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value)
              }}
              required
              minLength={8}
            />
          </div>

          {error !== null ? (
            <p className="login__error" role="alert">
              {error}
            </p>
          ) : null}

          <button className="button button--primary login__submit" type="submit" disabled={pending}>
            {pending ? t('login.pending') : t('posSignIn.linkSubmit')}
          </button>
        </form>
      </div>
    )
  }

  const shown = ticket === null ? t('posSignIn.noTicket') : error

  return (
    <div className="login">
      <div className="login__card">
        <span className="app-header__mark" aria-hidden="true" />
        <h1 className="login__title">{t('posSignIn.title')}</h1>
        {shown === null ? (
          <p className="login__hint" role="status">
            {t('posSignIn.pending')}
          </p>
        ) : (
          <>
            <p className="login__error" role="alert">
              {shown}
            </p>
            <Link className="button button--primary login__submit" to="/login" replace>
              {t('posSignIn.toLogin')}
            </Link>
          </>
        )}
      </div>
    </div>
  )
}
