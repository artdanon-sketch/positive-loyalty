import type { PairTabletResult } from '@positive/contracts'
import { useEffect, useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { ApiError, requestJson } from '../../shared/api/http'
import { useAuth } from '../../shared/auth/auth-context'
import { useT } from '../../shared/i18n'
import { readTabletKey, tabletCodeFrom, writeTabletKey } from '../../shared/tablet/tablet-key'
import { LanguageSwitch } from '../../shared/ui/language-switch'
import { QrScanner } from '../pos/components/qr-scanner'
import { isScannerSupported } from '../pos/components/scanner-support'

/**
 * Подключить этот планшет к заведению. docs/02, раздел 1.4.4.
 *
 * Сюда приводит QR из «Команды»: код — после `#`, на сервер страниц он не уходит.
 * В приложении «BonusOK Касса» камера телефона открыла бы браузер, а не приложение,
 * поэтому там тот же QR читает сама страница, а рядом — поле для кода.
 *
 * КНОПКА, А НЕ САМО. Код одноразовый, и подключённый телефон владельца выходит из
 * бэк-офиса — оба следствия человек должен выбрать, а не получить открытием ссылки.
 */
export function TabletPage(): ReactElement {
  const t = useT()
  const auth = useAuth()
  const navigate = useNavigate()

  const [code, setCode] = useState(() => tabletCodeFrom(window.location.hash))
  const [fromLink] = useState(code !== '')
  const [scanning, setScanning] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (window.location.hash !== '') {
      // Состояние записи — React Router-а: затирать его нельзя, только адрес.
      window.history.replaceState(window.history.state, '', window.location.pathname)
    }
  }, [])

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    setPending(true)
    setError(null)
    const previous = readTabletKey()
    void requestJson<PairTabletResult>('/auth/tablet/pair', {
      method: 'POST',
      body: JSON.stringify(previous === null ? { code } : { code, replaces: previous }),
    })
      .then(({ tabletKey }) => {
        if (!writeTabletKey(tabletKey)) {
          setError(t('tablet.noStorage'))
          return
        }
        auth.logout()
        void navigate('/login', { replace: true })
      })
      .catch((cause: unknown) => {
        setError(cause instanceof ApiError ? cause.message : t('login.error.network'))
      })
      .finally(() => {
        setPending(false)
      })
  }

  return (
    <div className="login">
      <div className="login__tools">
        <LanguageSwitch />
      </div>
      <form className="login__card" onSubmit={submit}>
        <span className="app-header__mark" aria-hidden="true" />
        <h1 className="login__title">{t('tablet.title')}</h1>
        <p className="login__hint">{t('tablet.hint')}</p>

        {scanning ? (
          <QrScanner
            onFound={(value) => {
              setCode(tabletCodeFrom(value))
              setScanning(false)
            }}
          />
        ) : null}

        {fromLink ? null : (
          <>
            <div className="login__field">
              <label className="login__label" htmlFor="tablet-code">
                {t('tablet.code')}
              </label>
              <input
                id="tablet-code"
                className="login__input tablet-code"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="ABCD 2345"
                maxLength={20}
                value={code}
                onChange={(event) => {
                  setCode(event.target.value)
                }}
                required
              />
              <span className="login__fieldHint">{t('tablet.code.hint')}</span>
            </div>
            {isScannerSupported() && !scanning ? (
              <button
                className="button"
                type="button"
                onClick={() => {
                  setScanning(true)
                }}
              >
                {t('tablet.scan')}
              </button>
            ) : null}
          </>
        )}

        {auth.session !== null ? <p className="login__hint">{t('tablet.willLogout')}</p> : null}

        {error !== null ? (
          <p className="login__error" role="alert">
            {error}
          </p>
        ) : null}

        <button
          className="button button--primary login__submit"
          type="submit"
          disabled={pending || code.trim() === ''}
        >
          {pending ? t('login.pending') : t('tablet.submit')}
        </button>
        <Link className="link-button" to="/login">
          {t('tablet.cancel')}
        </Link>
      </form>
    </div>
  )
}
