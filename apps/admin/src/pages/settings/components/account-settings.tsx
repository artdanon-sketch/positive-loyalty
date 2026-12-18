import { useState } from 'react'
import type { FormEvent, ReactElement } from 'react'

import { useT } from '../../../shared/i18n'
import { useAccount, useChangePassword } from '../account-hooks'

/**
 * Свой пароль в бэк-офисе: задать или сменить. docs/02, раздел 1.6.
 *
 * Пароля ещё нет (владелец вошёл из POSik) — поле «текущий» не показываем: ставим первый.
 * Пароль есть — спрашиваем текущий, чтобы чужой, севший за открытый бэк-офис, не сменил его.
 */
export function AccountSettingsSection(): ReactElement | null {
  const t = useT()
  const account = useAccount()
  const change = useChangePassword()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [mismatch, setMismatch] = useState(false)

  if (account.data === undefined) {
    return account.isError ? (
      <p className="state__hint state__hint--error" role="alert">
        {account.error.message}
      </p>
    ) : null
  }

  const { hasPassword, email } = account.data
  const tooShort = next.length > 0 && next.length < 8

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (next !== repeat) {
      setMismatch(true)
      return
    }
    setMismatch(false)
    change.mutate(
      { newPassword: next, ...(hasPassword ? { currentPassword: current } : {}) },
      {
        onSuccess: () => {
          setCurrent('')
          setNext('')
          setRepeat('')
        },
      },
    )
  }

  return (
    <section className="panel" aria-labelledby="account-title">
      <h2 className="panel__title" id="account-title">
        {t('account.title')}
      </h2>
      <p className="field__hint">
        {hasPassword ? t('account.hint') : t('account.hint.first')}
        {email === null ? '' : ` ${t('account.email').replace('{email}', email)}`}
      </p>

      <form className="form" onSubmit={submit}>
        {hasPassword ? (
          <label className="field">
            <span className="field__label">{t('account.current')}</span>
            <input
              autoComplete="current-password"
              className="field__input"
              type="password"
              value={current}
              onChange={(event) => {
                setCurrent(event.target.value)
              }}
            />
          </label>
        ) : null}

        <label className="field">
          <span className="field__label">{t('account.new')}</span>
          <input
            autoComplete="new-password"
            className="field__input"
            minLength={8}
            type="password"
            value={next}
            onChange={(event) => {
              setNext(event.target.value)
            }}
          />
          <span className="field__hint">{t('account.new.hint')}</span>
        </label>

        <label className="field">
          <span className="field__label">{t('account.repeat')}</span>
          <input
            autoComplete="new-password"
            className="field__input"
            type="password"
            value={repeat}
            onChange={(event) => {
              setRepeat(event.target.value)
              setMismatch(false)
            }}
          />
        </label>

        {mismatch ? <p className="state__hint">{t('account.mismatch')}</p> : null}
        {tooShort ? <p className="state__hint">{t('account.tooShort')}</p> : null}
        {change.isError ? (
          <p className="state__hint state__hint--error" role="alert">
            {change.error.message}
          </p>
        ) : null}
        {change.isSuccess ? (
          <p className="state__hint state__hint--ok" role="status">
            {t('account.saved')}
          </p>
        ) : null}

        <button
          className="button button--primary"
          disabled={change.isPending || next.length < 8 || repeat.length === 0}
          type="submit"
        >
          {hasPassword ? t('account.save') : t('account.saveFirst')}
        </button>
      </form>
    </section>
  )
}
