import { useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { REFERRAL_PAYOUT_MAX } from '@positive/contracts'
import type { ReferralRewardMode } from '@positive/contracts'

import { bahtToMinor } from '../../../shared/format/baht-input'
import { fill } from '../../../shared/format/fill'
import { formatBaht, formatDate, formatSignedBaht } from '../../../shared/format/format'
import { FieldError } from '../../../shared/forms/field-error'
import { focusField } from '../../../shared/forms/focus-field'
import { useT } from '../../../shared/i18n'
import { useReferralCash, useReferralPayout, useSetReferralMode } from '../card-hooks'

/**
 * «Награда за друзей» в карточке гостя — только у владельца. docs/02, раздел 5.6.9.
 *
 * Владелец 07.12.2026: «и так и так, в зависимости кому что я выберу» — одному
 * гостю баллы на карту, другому деньги. Переключение действует вперёд: уже
 * начисленное остаётся, где легло.
 *
 * «ВЫПЛАЧЕНО» — ТОЛЬКО ОТМЕТКА. Деньги заведение отдаёт само (наличными,
 * переводом), здесь пишется сумма и как выплатили. Ключ повтора — один на одно
 * намерение, как у «Баллов вручную».
 */

const newKey = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`

const MODES: readonly ReferralRewardMode[] = ['POINTS', 'CASH']

export function GuestReferralCash({ guestId }: { guestId: string }): ReactElement {
  const t = useT()
  const cash = useReferralCash(guestId, true)
  const setMode = useSetReferralMode(guestId)
  const payout = useReferralPayout(guestId)

  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState('')
  const [comment, setComment] = useState('')
  const [key, setKey] = useState(newKey)
  const [tried, setTried] = useState(false)

  if (cash.isPending) {
    return (
      <section className="gift" aria-label={t('referralCash.title')}>
        <p className="state__hint" role="status">
          {t('common.loading')}
        </p>
      </section>
    )
  }

  if (cash.isError) {
    return (
      <section className="gift" aria-label={t('referralCash.title')}>
        <p className="state__hint state__hint--error" role="alert">
          {cash.error.message}{' '}
          <button
            className="button"
            type="button"
            onClick={() => {
              void cash.refetch()
            }}
          >
            {t('common.retry')}
          </button>
        </p>
      </section>
    )
  }

  const data = cash.data
  const minor = bahtToMinor(amount)
  const amountOk = minor !== null && minor <= Math.min(REFERRAL_PAYOUT_MAX, data.toPay)
  const commentOk = comment.trim().length > 0
  const amountError =
    (tried || amount.trim() !== '') && !amountOk
      ? fill(t('referralCash.amountInvalid'), { toPay: formatBaht(data.toPay) })
      : null
  const commentError = tried && !commentOk ? t('referralCash.commentMissing') : null

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()

    if (payout.isPending) {
      return
    }

    if (minor === null || !amountOk || !commentOk) {
      setTried(true)
      focusField(amountOk ? 'referral-cash-comment' : 'referral-cash-amount')
      return
    }

    payout.mutate(
      { key, input: { amount: minor, comment: comment.trim() } },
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

  return (
    <section className="gift referral-cash" aria-labelledby="referral-cash-title">
      <h3 className="guest-card__section" id="referral-cash-title">
        {t('referralCash.title')}
      </h3>

      <div className="choice" role="group" aria-label={t('referralCash.mode')}>
        {MODES.map((option) => (
          <button
            key={option}
            className={
              data.mode === option ? 'choice__option choice__option--on' : 'choice__option'
            }
            type="button"
            aria-pressed={data.mode === option}
            disabled={setMode.isPending}
            onClick={() => {
              if (data.mode !== option) {
                setMode.mutate(option)
              }
            }}
          >
            {t(option === 'CASH' ? 'referralCash.modeCash' : 'referralCash.modePoints')}
          </button>
        ))}
      </div>
      <p className="field__hint">
        {t(data.mode === 'CASH' ? 'referralCash.hintCash' : 'referralCash.hintPoints')}
      </p>
      {setMode.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {setMode.error.message}
        </p>
      ) : null}

      <dl className="referral-cash__sums">
        <div>
          <dt>{t('referralCash.earned')}</dt>
          <dd>{formatBaht(data.earned)}</dd>
        </div>
        <div>
          <dt>{t('referralCash.toPay')}</dt>
          <dd className={data.toPay < 0 ? 'referral-cash__minus' : undefined}>
            {formatBaht(data.toPay)}
          </dd>
        </div>
        <div>
          <dt>{t('referralCash.paidOut')}</dt>
          <dd>{formatBaht(data.paidOut)}</dd>
        </div>
      </dl>

      {payout.isSuccess && !open ? (
        <p className="gift__done" role="status">
          {fill(t('referralCash.done'), {
            amount: formatBaht(payout.data.amount),
            toPay: formatBaht(payout.data.toPay),
          })}
        </p>
      ) : null}

      {data.toPay > 0 && !open ? (
        <button
          className="button gift__open"
          type="button"
          onClick={() => {
            payout.reset()
            setTried(false)
            setAmount(String(data.toPay / 100))
            setOpen(true)
          }}
        >
          {t('referralCash.payOpen')}
        </button>
      ) : null}

      {open ? (
        <form className="gift__form" onSubmit={submit}>
          <div className="field">
            <label className="field__label" htmlFor="referral-cash-amount">
              {t('referralCash.amount')}
            </label>
            <input
              id="referral-cash-amount"
              className="field__input"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={amountError !== null}
              aria-describedby={amountError === null ? undefined : 'referral-cash-amount-error'}
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value)
              }}
            />
            <FieldError id="referral-cash-amount-error" text={amountError} />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="referral-cash-comment">
              {t('referralCash.comment')}
            </label>
            <input
              id="referral-cash-comment"
              className="field__input"
              type="text"
              maxLength={200}
              autoComplete="off"
              placeholder={t('referralCash.commentPlaceholder')}
              aria-invalid={commentError !== null}
              aria-describedby={commentError === null ? undefined : 'referral-cash-comment-error'}
              value={comment}
              onChange={(event) => {
                setComment(event.target.value)
              }}
            />
            <FieldError id="referral-cash-comment-error" text={commentError} />
          </div>
          {payout.isError ? (
            <p className="state__hint state__hint--error" role="alert">
              {payout.error.message}
            </p>
          ) : null}
          <div className="panel__actions">
            <button
              className="button"
              type="button"
              onClick={() => {
                setOpen(false)
              }}
            >
              {t('pointsForm.cancel')}
            </button>
            <button className="button button--primary" type="submit" disabled={payout.isPending}>
              {payout.isPending ? t('common.saving') : t('referralCash.paySubmit')}
            </button>
          </div>
        </form>
      ) : null}

      {data.history.length > 0 ? (
        <ul className="referral-cash__history">
          {data.history.map((row) => (
            <li key={row.id}>
              <span>
                {formatDate(row.createdAt)} · {t(`referralCash.type.${row.type}`)}
                {row.comment === null ? null : ` · ${row.comment}`}
              </span>
              <span>{formatSignedBaht(row.amount)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
