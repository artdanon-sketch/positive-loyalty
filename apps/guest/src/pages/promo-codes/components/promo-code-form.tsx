import { useState } from 'react'
import type { FormEvent, ReactElement } from 'react'

import { useErrorText } from '../../../shared/errors/error-text'
import { useT } from '../../../shared/i18n/i18n-context'
import { useClaimPromoCode } from '../hooks'

/**
 * «Ввести промокод». Код проверяет касса POSitive; отказ — словами и что делать.
 * «Нет такого» отвечаем и на служебные коды: подтверждать угаданное нельзя.
 */
export function PromoCodeForm(): ReactElement {
  const t = useT()
  const errorText = useErrorText()
  const claim = useClaimPromoCode()
  const [code, setCode] = useState('')
  const result = claim.data

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    claim.mutate(code.trim(), {
      onSuccess: (answer) => {
        if (answer.ok) setCode('')
      },
    })
  }

  return (
    <form className="promo-form" onSubmit={submit}>
      <label className="field">
        <span className="field__label">{t('promoCodes.label')}</span>
        <input
          className="field__input promo-form__input"
          value={code}
          maxLength={40}
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          placeholder={t('promoCodes.placeholder')}
          onChange={(event) => {
            setCode(event.target.value)
            claim.reset()
          }}
        />
      </label>
      <button
        className="scan__submit"
        type="submit"
        disabled={code.trim() === '' || claim.isPending}
      >
        {claim.isPending ? t('promoCodes.checking') : t('promoCodes.submit')}
      </button>
      {claim.isError ? (
        <p className="scan__error" role="alert">
          {errorText(claim.error)}
        </p>
      ) : result === undefined ? null : result.ok ? (
        <p className="promo-form__ok" role="status">
          {t(result.already ? 'promoCodes.already' : 'promoCodes.added')}
        </p>
      ) : (
        <p className="scan__error" role="alert">
          {t(`promoCodes.problem.${result.problem}`)}
        </p>
      )}
    </form>
  )
}
