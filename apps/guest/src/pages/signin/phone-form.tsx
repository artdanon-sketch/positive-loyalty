import { useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { GUEST_PHONE_E164, normalizeGuestPhone } from '@positive/contracts'

import { ApiError } from '../../shared/api/api-client'
import { useT } from '../../shared/i18n/i18n-context'
import { useSession } from '../../shared/session/session-context'

/**
 * Вход по телефону: номер → код. docs/02, разделы 1.1–1.2.
 *
 * Два шага на одном экране, без перехода: переход между страницами посреди ввода кода теряет
 * контекст, а гость стоит у кассы. Возврат к телефону — ссылкой, чтобы исправить опечатку не
 * начиная сначала.
 *
 * ПОКАЗЫВАЕМ, ТОЛЬКО КОГДА СЕРВЕР УМЕЕТ ДОСЛАТЬ КОД (`/health`, `logins.phone`). На боевой
 * SMS-провайдера нет: гость вводил номер и ждал кода, которого не будет. Владелец
 * 15.12.2026: «убери поле телефона со входа».
 *
 * Вне production сервер возвращает код в ответе — показываем его подсказкой.
 */
export function PhoneForm(): ReactElement {
  const t = useT()
  const session = useSession()
  const [phone, setPhone] = useState('+66')
  const [code, setCode] = useState('')
  const [requestId, setRequestId] = useState<string | null>(null)
  const [devCode, setDevCode] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const describe = (cause: unknown): string =>
    cause instanceof ApiError ? cause.message : t('signin.error.network')

  const onRequest = (event: FormEvent): void => {
    event.preventDefault()
    // Сервер нормализует сам (OtpRequestInput); здесь — на случай API старше фронта.
    const normalized = normalizeGuestPhone(phone)

    // Не похоже на телефон — говорим, как набрать, а не «Некорректный запрос» сервера.
    if (!GUEST_PHONE_E164.test(normalized)) {
      setError(t('signin.error.phone'))
      return
    }

    setPending(true)
    setError(null)

    void session
      .requestCode(normalized)
      .then((result) => {
        // На экране кода — номер, на который код ушёл: «06…» француза и тайский
        // мобильный не отличить, пусть человек увидит «+66» (ревью круга 2, Ж3).
        setPhone(normalized)
        setRequestId(result.requestId)
        setDevCode(result.devCode ?? null)
      })
      .catch((cause: unknown) => {
        setError(describe(cause))
      })
      .finally(() => {
        setPending(false)
      })
  }

  const onVerify = (event: FormEvent): void => {
    event.preventDefault()
    if (requestId === null) {
      return
    }

    setPending(true)
    setError(null)

    void session.verifyCode(requestId, code.trim()).catch((cause: unknown) => {
      setError(describe(cause))
      setPending(false)
    })
  }

  return (
    <form className="signin__phone" onSubmit={requestId === null ? onRequest : onVerify}>
      {requestId === null ? (
        <>
          <p className="signin__hint">{t('signin.hint.phone')}</p>

          <label className="signin__field">
            <span className="signin__label">{t('signin.phone')}</span>
            <input
              className="signin__input"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              onChange={(event) => {
                setPhone(event.target.value)
              }}
              required
              minLength={9}
            />
          </label>
        </>
      ) : (
        <>
          <p className="signin__hint">
            {t('signin.hint.code')} {t('signin.sentTo')} <b>{phone}</b>
          </p>

          <label className="signin__field">
            <span className="signin__label">{t('signin.code')}</span>
            <input
              className="signin__input signin__input--code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => {
                setCode(event.target.value.replace(/\D/g, '').slice(0, 6))
              }}
              required
              minLength={6}
              maxLength={6}
            />
          </label>

          {devCode !== null ? (
            <p className="signin__dev">
              {t('signin.devCode')} <b>{devCode}</b>
            </p>
          ) : null}

          <button
            className="signin__back"
            type="button"
            onClick={() => {
              setRequestId(null)
              setCode('')
              setDevCode(null)
              setError(null)
            }}
          >
            {t('signin.changePhone')}
          </button>
        </>
      )}

      {error !== null ? (
        <p className="signin__error" role="alert">
          {error}
        </p>
      ) : null}

      <button className="signin__submit" type="submit" disabled={pending}>
        {pending
          ? t('signin.pending')
          : requestId === null
            ? t('signin.getCode')
            : t('signin.submit')}
      </button>
    </form>
  )
}
