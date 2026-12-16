import { useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { ApiError } from '../../../shared/api/api-client'
import { useErrorText } from '../../../shared/errors/error-text'
import { useT } from '../../../shared/i18n/i18n-context'
import { useClaimInvite, useVenueDirectory } from '../../card/hooks'
import { classifyScan } from '../scanner-support'

export function ManualEntry({
  initialCode,
  autoFocus,
  error,
  onLink,
  onError,
  onDone,
}: {
  initialCode: string | null
  /** Клавиатура сразу; под сканером Telegram она бы только мешала. */
  autoFocus: boolean
  error: string | null
  onLink: (raw: string) => void
  onError: (message: string | null) => void
  onDone: (tenantId: string) => void
}): ReactElement {
  const t = useT()
  const errorText = useErrorText()
  const claim = useClaimInvite()
  const [value, setValue] = useState(initialCode ?? '')
  const [tenantId, setTenantId] = useState('')
  const parsed = classifyScan(value)
  // Список заведений нужен, только когда введён код: ссылка сама знает заведение.
  const directory = useVenueDirectory(parsed.kind === 'code')
  const venues = directory.data?.items ?? []

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (parsed.kind !== 'code') {
      onLink(value)
      return
    }
    if (tenantId === '') {
      onError(t('scan.pickVenue'))
      return
    }
    // Код не говорит, чей он: сначала как приглашение друга, не вышло — как источник.
    claim.mutate(
      { kind: 'referral', tenantId, code: parsed.code },
      {
        onSuccess: () => {
          onDone(tenantId)
        },
        onError: (error) => {
          // Не нашёлся как приглашение друга — пробуем как код источника. Остальные
          // отказы (нет связи, слишком часто, своя ссылка) говорим как есть.
          if (!(error instanceof ApiError && error.status === 404)) {
            onError(errorText(error))
            return
          }
          claim.mutate(
            { kind: 'channel', tenantId, code: parsed.code },
            {
              onSuccess: () => {
                onDone(tenantId)
              },
              onError: () => {
                onError(t('scan.codeRejected'))
              },
            },
          )
        },
      },
    )
  }

  return (
    <form className="scan__form" onSubmit={submit}>
      <label className="field">
        <span className="field__label">{t('scan.manualLabel')}</span>
        <input
          className="field__input"
          value={value}
          autoFocus={autoFocus}
          autoCapitalize="characters"
          autoComplete="off"
          placeholder={t('scan.manualPlaceholder')}
          onChange={(event) => {
            setValue(event.target.value)
            onError(null)
          }}
        />
      </label>

      {parsed.kind === 'code' ? (
        <label className="field">
          <span className="field__label">{t('scan.venue')}</span>
          <select
            className="field__input"
            value={tenantId}
            onChange={(event) => {
              setTenantId(event.target.value)
              onError(null)
            }}
          >
            <option value="">{t('scan.venuePick')}</option>
            {venues.map((venue) => (
              <option key={venue.tenantId} value={venue.tenantId}>
                {venue.brandName}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {error === null ? null : (
        <p className="scan__error" role="alert">
          {error}
        </p>
      )}

      <button
        className="scan__submit"
        type="submit"
        disabled={value.trim() === '' || claim.isPending}
      >
        {claim.isPending ? t('scan.sending') : t('scan.submit')}
      </button>
      <p className="scan__note">{t('scan.manualHint')}</p>
    </form>
  )
}
