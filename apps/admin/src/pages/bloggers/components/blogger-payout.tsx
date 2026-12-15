import { useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import type { AdminPartner } from '@positive/contracts'

import { bahtToMinor } from '../../../shared/format/baht-input'
import { fill } from '../../../shared/format/fill'
import { formatBaht } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import { useBloggerPayout } from '../hooks'

const newKey = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`

/**
 * «Выплачено» блогеру — только отметка: деньги заведение отдаёт само. Ключ
 * повтора — один на одно намерение: двойное нажатие не выплатит дважды.
 */
export function BloggerPayout({ partner }: { partner: AdminPartner }): ReactElement | null {
  const t = useT()
  const payout = useBloggerPayout()
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState('')
  const [comment, setComment] = useState('')
  const [key, setKey] = useState(newKey)

  const due = partner.totals.due
  const minor = bahtToMinor(amount)
  const amountOk = minor !== null && minor > 0 && minor <= due
  const ready = amountOk && comment.trim().length > 0

  if (!open) {
    return (
      <>
        {payout.isSuccess ? (
          <p className="state__hint" role="status">
            {fill(t('bloggers.payDone'), { due: formatBaht(payout.data.due) })}
          </p>
        ) : null}
        {due > 0 ? (
          <button
            className="button"
            type="button"
            onClick={() => {
              payout.reset()
              setAmount(String(due / 100))
              setOpen(true)
            }}
          >
            {t('bloggers.payOpen')}
          </button>
        ) : null}
      </>
    )
  }

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()

    if (!ready || minor === null || payout.isPending) {
      return
    }

    payout.mutate(
      { partnerId: partner.id, key, input: { amount: minor, comment: comment.trim() } },
      {
        onSuccess: () => {
          setKey(newKey())
          setAmount('')
          setComment('')
          setOpen(false)
        },
      },
    )
  }

  const amountId = `blogger-amount-${partner.id}`
  const commentId = `blogger-comment-${partner.id}`

  return (
    <form className="gift__form" onSubmit={submit}>
      <div className="field">
        <label className="field__label" htmlFor={amountId}>
          {t('bloggers.amount')}
        </label>
        <input
          id={amountId}
          className="field__input"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={amount.trim() !== '' && !amountOk}
          value={amount}
          onChange={(event) => {
            setAmount(event.target.value)
          }}
        />
        {amount.trim() !== '' && !amountOk ? (
          <span className="field__hint field__hint--error">
            {fill(t('bloggers.amountInvalid'), { due: formatBaht(due) })}
          </span>
        ) : null}
      </div>
      <div className="field">
        <label className="field__label" htmlFor={commentId}>
          {t('bloggers.comment')}
        </label>
        <input
          id={commentId}
          className="field__input"
          type="text"
          maxLength={200}
          placeholder={t('bloggers.commentPlaceholder')}
          value={comment}
          onChange={(event) => {
            setComment(event.target.value)
          }}
        />
      </div>
      {payout.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {payout.error.message}
        </p>
      ) : null}
      <div className="form-row">
        <button
          className="button button--primary"
          type="submit"
          disabled={!ready || payout.isPending}
        >
          {payout.isPending ? t('common.saving') : t('bloggers.paySubmit')}
        </button>
        <button
          className="button"
          type="button"
          onClick={() => {
            setOpen(false)
          }}
        >
          {t('bloggers.payCancel')}
        </button>
      </div>
    </form>
  )
}
