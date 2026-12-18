import type { CommitResult, PosGuest } from '@positive/contracts'
import type { ReactElement } from 'react'

import { fill } from '../../../shared/format/fill'
import { formatBaht, formatPoints } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import { useVoid } from '../hooks'
import { minutesToVoid } from '../recent-sales'
import type { RecentSale } from '../recent-sales'
import { useNow } from '../use-now'
import { IssuedGrants } from './offer-lines'
import { Problem } from './problem'

/**
 * Шаг 3: что именно получил гость. Не галочка, а число — кассир зачитывает его вслух,
 * и от точности зависит доверие к программе.
 */
export function DoneStep({
  guest,
  result,
  sale,
  onVoided,
  onNext,
}: {
  guest: PosGuest
  result: CommitResult
  sale: RecentSale
  onVoided: (transactionId: string) => void
  onNext: () => void
}): ReactElement {
  const t = useT()
  const voidSale = useVoid()
  const left = minutesToVoid(sale, useNow())

  if (voidSale.isSuccess) {
    return (
      <div className="till-done">
        <p className="till-done__title" aria-live="polite">
          {t('pos.done.voided')}
        </p>
        <button
          className="till-action till-action--earn till-action--center"
          type="button"
          onClick={onNext}
        >
          {t('pos.done.next')}
        </button>
      </div>
    )
  }

  const discounted = result.discount > 0
  const onlyRedeemed = !discounted && result.redeemed > 0 && result.earned === 0

  return (
    <div className="till-done">
      <p className="till-done__name">{guest.displayName ?? t('pos.guest.noName')}</p>
      <p className="till-done__big" aria-live="polite">
        {discounted
          ? fill(t('pos.done.discount'), { amount: formatBaht(result.discount) })
          : onlyRedeemed
            ? `−${formatPoints(result.redeemed)}`
            : `+${formatPoints(result.earned)}`}
      </p>
      <p className="till-done__text">
        {discounted ? null : t(onlyRedeemed ? 'pos.done.redeemedWord' : 'pos.done.earnedWord')}
      </p>

      <dl className="till-details">
        {discounted && result.earned > 0 ? (
          <div>
            <dt>{t('pos.confirm.earn')}</dt>
            <dd>+{formatPoints(result.earned)}</dd>
          </div>
        ) : null}
        {result.redeemed > 0 && !onlyRedeemed ? (
          <div>
            <dt>{t('pos.done.redeemed')}</dt>
            <dd>−{formatPoints(result.redeemed)}</dd>
          </div>
        ) : null}
        {result.welcomeBonus > 0 ? (
          <div>
            <dt>{t('pos.confirm.welcome')}</dt>
            <dd>+{formatPoints(result.welcomeBonus)}</dd>
          </div>
        ) : null}
        <div>
          <dt>{t('pos.done.balance')}</dt>
          <dd>{formatPoints(result.newBalance)}</dd>
        </div>
      </dl>

      <IssuedGrants grants={result.grantsIssued} />

      <button
        className="till-action till-action--earn till-action--center"
        type="button"
        onClick={onNext}
      >
        {t('pos.done.next')}
      </button>
      {left === 0 ? null : (
        <button
          className="till-action till-action--plain till-action--center"
          type="button"
          disabled={voidSale.isPending}
          onClick={() => {
            voidSale.mutate(
              { transactionId: result.transactionId, reason: 'WRONG_AMOUNT' },
              {
                onSuccess: () => {
                  onVoided(result.transactionId)
                },
              },
            )
          }}
        >
          {t('pos.done.void')} · {left} {t('pos.done.minutes')}
        </button>
      )}

      {voidSale.isError ? (
        <Problem title={t('pos.recent.failed')}>{voidSale.error.message}</Problem>
      ) : null}
    </div>
  )
}
