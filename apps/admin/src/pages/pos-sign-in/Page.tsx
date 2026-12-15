import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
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
 */

const readTicket = (): string | null =>
  new URLSearchParams(window.location.hash.slice(1)).get('ticket')

export function PosSignInPage(): ReactElement {
  const t = useT()
  const auth = useAuth()
  const navigate = useNavigate()

  const [ticket] = useState(readTicket)
  const [error, setError] = useState<string | null>(null)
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
        // 403 — билет настоящий, но человека нет в «Команде»: текст сервера говорит, что делать.
        setError(
          cause instanceof ApiError && cause.code === 'POS_TICKET_NO_STAFF'
            ? cause.message
            : t(cause instanceof ApiError ? 'posSignIn.expired' : 'login.error.network'),
        )
      })
  }, [auth, navigate, t, ticket])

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
