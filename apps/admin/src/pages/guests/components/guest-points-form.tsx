import { useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { POINTS_ADJUST_MAX, POINTS_REASON_MIN } from '@positive/contracts'

import { bahtToMinor } from '../../../shared/format/baht-input'
import { fill } from '../../../shared/format/fill'
import { formatPoints, formatSignedPoints } from '../../../shared/format/format'
import { FieldError } from '../../../shared/forms/field-error'
import { focusField } from '../../../shared/forms/focus-field'
import { useT } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { useAdjustPoints } from '../card-hooks'
import { NoticeForecast } from './notice-forecast'

/**
 * «Баллы вручную» в карточке гостя — только у владельца.
 * docs/02, раздел 5.2.3 · docs/11, У5.
 *
 * НАЧИСЛИТЬ ИЛИ СПИСАТЬ — ПЕРЕКЛЮЧАТЕЛЕМ, А НЕ МИНУСОМ В ПОЛЕ. Минус в сумме легко
 * не заметить, а выбранное «Списать» — нет. Сумма в батах, на сервер уходит
 * в сатангах (железное правило 4). Причина обязательна: она в истории действий.
 * Частые причины — одним нажатием, у начисления и списания свои.
 *
 * ОДИН КЛЮЧ ПОВТОРА НА ОДНО НАМЕРЕНИЕ, как у подарка: связь оборвалась, нажали
 * ещё раз — уйдёт тот же ключ, и баланс не поправится дважды. После успеха —
 * новый ключ.
 */

const newKey = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`

type Direction = 'EARN' | 'SPEND'

/** Не короче 8 знаков на обоих языках: прежний сервер короче не принимал. */
const REASONS: Readonly<Record<Direction, readonly TranslationKey[]>> = {
  EARN: [
    'pointsForm.reason.gift',
    'pointsForm.reason.missed',
    'pointsForm.reason.receipt',
    'pointsForm.reason.sorry',
  ],
  SPEND: ['pointsForm.reason.receipt', 'pointsForm.reason.extra', 'pointsForm.reason.refund'],
}

export function GuestPointsForm({
  guestId,
  startsOpen = false,
}: {
  guestId: string
  /** Пришли сюда именно за баллами — форма сразу раскрыта. */
  startsOpen?: boolean
}): ReactElement {
  const t = useT()
  const adjust = useAdjustPoints(guestId)

  const [open, setOpen] = useState(startsOpen)
  const [direction, setDirection] = useState<Direction>('EARN')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [key, setKey] = useState(newKey)
  /** Нажали «Отправить» — теперь пустые поля подсвечены. */
  const [tried, setTried] = useState(false)

  const minor = bahtToMinor(amount)
  const amountOk = minor !== null && minor <= POINTS_ADJUST_MAX
  const reasonOk = reason.trim().length >= POINTS_REASON_MIN
  const amountError =
    amount.trim() === ''
      ? tried
        ? t('pointsForm.amountMissing')
        : null
      : amountOk
        ? null
        : t('pointsForm.amountInvalid')
  const reasonError = tried && !reasonOk ? t('pointsForm.reasonMissing') : null

  const turn = (next: Direction): void => {
    // Подсказка прежнего направления новому не подходит; своё слово остаётся.
    const isPreset = (side: Direction): boolean =>
      REASONS[side].some((option) => t(option) === reason)

    if (isPreset(direction) && !isPreset(next)) {
      setReason('')
    }

    setDirection(next)
  }

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()

    if (adjust.isPending) {
      return
    }

    if (minor === null || !amountOk || !reasonOk) {
      setTried(true)
      focusField(amountOk ? 'points-form-reason' : 'points-form-amount')
      return
    }

    adjust.mutate(
      {
        key,
        input: { amount: direction === 'SPEND' ? -minor : minor, reason: reason.trim() },
      },
      {
        onSuccess: () => {
          setKey(newKey())
          setAmount('')
          setReason('')
          setDirection('EARN')
          setOpen(false)
        },
      },
    )
  }

  if (!open) {
    return (
      <section className="gift" aria-label={t('pointsForm.title')}>
        {adjust.isSuccess ? (
          <p className="gift__done" role="status">
            {fill(t('pointsForm.done'), {
              amount: formatSignedPoints(adjust.data.amount),
              balance: formatPoints(adjust.data.balance),
            })}
            <NoticeForecast notice={adjust.data.notice} />
          </p>
        ) : null}
        <button
          className="button button--primary gift__open"
          type="button"
          onClick={() => {
            adjust.reset()
            setTried(false)
            setOpen(true)
          }}
        >
          {t('pointsForm.open')}
        </button>
      </section>
    )
  }

  return (
    <form className="gift__form" aria-labelledby="points-form-title" onSubmit={submit}>
      <h3 className="guest-card__section" id="points-form-title">
        {t('pointsForm.title')}
      </h3>

      <fieldset className="term-form__group">
        <legend className="field__label">{t('pointsForm.direction')}</legend>
        <div className="choice">
          {(['EARN', 'SPEND'] as const).map((option) => (
            <button
              key={option}
              className={
                direction === option ? 'choice__option choice__option--on' : 'choice__option'
              }
              type="button"
              aria-pressed={direction === option}
              onClick={() => {
                if (option !== direction) {
                  turn(option)
                }
              }}
            >
              {t(option === 'EARN' ? 'pointsForm.earn' : 'pointsForm.spend')}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="field">
        <label className="field__label" htmlFor="points-form-amount">
          {t('pointsForm.amount')}
        </label>
        <input
          id="points-form-amount"
          className="field__input"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={amountError !== null}
          aria-describedby={amountError === null ? undefined : 'points-form-amount-error'}
          value={amount}
          onChange={(event) => {
            setAmount(event.target.value)
          }}
        />
        <FieldError id="points-form-amount-error" text={amountError} />
      </div>

      <div className="field">
        <label className="field__label" htmlFor="points-form-reason">
          {t('pointsForm.reason')}
        </label>
        <input
          id="points-form-reason"
          className="field__input"
          type="text"
          maxLength={300}
          autoComplete="off"
          aria-invalid={reasonError !== null}
          aria-describedby={
            reasonError === null ? 'points-form-reason-hint' : 'points-form-reason-error'
          }
          value={reason}
          onChange={(event) => {
            setReason(event.target.value)
          }}
        />
        {reasonError === null ? (
          <span className="field__hint" id="points-form-reason-hint">
            {t('pointsForm.reasonHint')}
          </span>
        ) : (
          <FieldError id="points-form-reason-error" text={reasonError} />
        )}
        <div className="gift__presets">
          {REASONS[direction].map((option) => (
            <button
              key={option}
              className="chip chip--neutral gift__preset"
              type="button"
              onClick={() => {
                setReason(t(option))
              }}
            >
              {t(option)}
            </button>
          ))}
        </div>
      </div>

      {adjust.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {adjust.error.message}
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
        <button className="button button--primary" type="submit" disabled={adjust.isPending}>
          {adjust.isPending
            ? t('common.saving')
            : t(direction === 'SPEND' ? 'pointsForm.submitSpend' : 'pointsForm.submitEarn')}
        </button>
      </div>
    </form>
  )
}
