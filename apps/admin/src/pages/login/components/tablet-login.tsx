import type { TabletRoster } from '@positive/contracts'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { ReactElement } from 'react'

import { ApiError, requestJson } from '../../../shared/api/http'
import { useAuth } from '../../../shared/auth/auth-context'
import { useT } from '../../../shared/i18n'

/**
 * Вход на подключённом планшете: своё имя и PIN. docs/02, раздел 1.4.4.
 *
 * КЛАВИАТУРА СВОЯ. Системная на планшете закрывает половину экрана и прячет имя,
 * под которым входят. Настоящее поле остаётся: с обычной клавиатуры PIN набирается так же.
 *
 * ОТКЛЮЧЁННЫЙ ПЛАНШЕТ САМ СЕБЯ НЕ ЗАБЫВАЕТ: кассир видит причину, а не внезапную
 * форму с почтой и паролем, которых у него нет.
 */

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const
const PIN_MIN = 4
const PIN_MAX = 6

export function TabletLogin({
  tabletKey,
  onOther,
  onReconnect,
}: {
  tabletKey: string
  onOther: () => void
  onReconnect: () => void
}): ReactElement {
  const t = useT()

  const roster = useQuery<TabletRoster, Error>({
    queryKey: ['tablet', 'roster', tabletKey],
    queryFn: () =>
      requestJson<TabletRoster>('/auth/tablet/staff', {
        method: 'POST',
        body: JSON.stringify({ tabletKey }),
      }),
    // Владелец задал кассиру PIN — человек появляется без перезапуска планшета.
    refetchInterval: 60_000,
    // Без сети запрос обязан упасть, а не встать на паузу: иначе «Загрузка» навсегда.
    networkMode: 'always',
    retry: false,
  })

  const [staffId, setStaffId] = useState<string | null>(null)

  const other = (
    <button className="link-button" type="button" onClick={onOther}>
      {t('tablet.other')}
    </button>
  )

  const revoked = roster.error instanceof ApiError && roster.error.code === 'TABLET_REVOKED'

  if (roster.data === undefined || revoked) {
    return (
      <div className="login__card">
        <h1 className="login__title">{t('tablet.who')}</h1>
        {roster.isError ? (
          <>
            <p className="login__error" role="alert">
              {roster.error instanceof ApiError ? roster.error.message : t('login.error.network')}
            </p>
            <button
              className="button button--primary"
              type="button"
              onClick={() => {
                if (revoked) {
                  onReconnect()
                } else {
                  void roster.refetch()
                }
              }}
            >
              {revoked ? t('tablet.reconnect') : t('common.retry')}
            </button>
          </>
        ) : (
          <p className="login__hint" role="status">
            {t('common.loading')}
          </p>
        )}
        {other}
      </div>
    )
  }

  const { venue, label, staff } = roster.data
  const person = staff.find((item) => item.id === staffId) ?? null

  return (
    <div className="tablet-login" data-quiet-update="">
      <header className="tablet-login__head">
        <b>{venue}</b>
        <span>{label}</span>
      </header>

      <section>
        <h1 className="login__title">{t('tablet.who')}</h1>
        {staff.length === 0 ? (
          <p className="login__hint">{t('tablet.empty')}</p>
        ) : (
          <div className="tablet-login__people" role="group" aria-label={t('tablet.who')}>
            {staff.map((item) => (
              <button
                key={item.id}
                className={
                  item.id === staffId
                    ? 'tablet-login__person tablet-login__person--on'
                    : 'tablet-login__person'
                }
                type="button"
                aria-pressed={item.id === staffId}
                onClick={() => {
                  setStaffId(item.id)
                }}
              >
                <span className="tablet-login__face" aria-hidden="true">
                  {[...item.displayName][0]?.toUpperCase()}
                </span>
                {item.displayName}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Ключ: сменили имя — поле пустое и снова в фокусе. */}
      {person === null ? null : <PinPad key={person.id} tabletKey={tabletKey} person={person} />}

      <footer className="tablet-login__foot">{other}</footer>
    </div>
  )
}

function PinPad({
  tabletKey,
  person,
}: {
  tabletKey: string
  person: TabletRoster['staff'][number]
}): ReactElement {
  const t = useT()
  const auth = useAuth()

  const [pin, setPin] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const change = (next: string): void => {
    setError(null)
    setPin(next.replace(/\D/g, '').slice(0, PIN_MAX))
  }

  const submit = (): void => {
    if (pin.length < PIN_MIN || pending) {
      return
    }
    setPending(true)
    setError(null)
    void auth
      .loginByTablet(tabletKey, person.id, pin)
      // Дальше ведёт сама страница входа: с появлением сессии она уходит на кассу.
      .catch((cause: unknown) => {
        setPin('')
        setError(cause instanceof ApiError ? cause.message : t('login.error.network'))
      })
      .finally(() => {
        setPending(false)
      })
  }

  const key = (label: string, onClick: () => void, name?: string): ReactElement => (
    <button
      key={label}
      className="tablet-login__key"
      type="button"
      aria-label={name ?? label}
      onClick={onClick}
    >
      {label}
    </button>
  )

  const digit = (value: string): ReactElement =>
    key(value, () => {
      change(pin + value)
    })

  return (
    <form
      className="tablet-login__pin"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <label className="login__label" htmlFor="tablet-pin">
        {person.displayName} · PIN
      </label>
      <input
        id="tablet-pin"
        className="login__input tablet-login__input"
        type="password"
        // none — без системной клавиатуры: своя уже на экране.
        inputMode="none"
        autoComplete="off"
        autoFocus
        maxLength={PIN_MAX}
        value={pin}
        onChange={(event) => {
          change(event.target.value)
        }}
      />
      {error !== null ? (
        <p className="login__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="tablet-login__keys">
        {KEYS.map(digit)}
        {key(
          '←',
          () => {
            change(pin.slice(0, -1))
          },
          t('tablet.erase'),
        )}
        {digit('0')}
        <button
          className="tablet-login__key tablet-login__key--go"
          type="submit"
          disabled={pin.length < PIN_MIN || pending}
        >
          {pending ? '…' : t('login.submit')}
        </button>
      </div>
    </form>
  )
}
