import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'

import { bahtToMinor } from '../../../shared/format/baht-input'
import { useT } from '../../../shared/i18n'
import { generateReceiptId } from '../hooks'
import type { OfflineQueueState } from '../use-offline-queue'
import { useWide } from '../use-wide'
import { Keypad } from './keypad'
import { Problem } from './problem'

/**
 * Связь пропала до того, как гостя нашли: телефон он уже назвал, этого хватит.
 *
 * Отдельный экран, а не флаг внутри обычного: показать здесь нечего — ни гостя, ни
 * расчёта. Общий экран с половиной выключенных блоков врал бы видом, будто всё как всегда.
 */
export function OfflineSaleStep({
  phone,
  queue,
  onQueued,
  onCancel,
}: {
  phone: string
  queue: OfflineQueueState
  onQueued: (receiptId: string) => void
  onCancel: () => void
}): ReactElement {
  const t = useT()
  const wide = useWide()
  const [amount, setAmount] = useState('')
  const [receiptNumber, setReceiptNumber] = useState('')
  const [failed, setFailed] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const minor = bahtToMinor(amount)
  const number = receiptNumber.trim()

  return (
    <div className="till-grid">
      <div className="till-grid__side">
        <button className="till-back" type="button" onClick={onCancel}>
          ← {t('pos.sale.other')}
        </button>
        <div className="till-card till-card--plain">
          <b className="till-card__name">{phone}</b>
          <p className="till-card__meta">{t('pos.offline.blind')}</p>
        </div>
      </div>

      <form
        className="till-grid__main"
        onSubmit={(event) => {
          event.preventDefault()
          if (minor === null) {
            return
          }
          const receiptId = generateReceiptId()
          const accepted = queue.queueSale({
            receiptId,
            target: { kind: 'PHONE', phone },
            amount: minor,
            ...(number === '' ? {} : { receiptNumber: number }),
          })
          if (accepted) {
            onQueued(receiptId)
          } else {
            setFailed(true)
          }
        }}
      >
        <label className="till-sum">
          <span>{t('pos.amount.label')}</span>
          <input
            className="till-sum__input"
            ref={inputRef}
            type="text"
            inputMode={wide ? 'none' : 'decimal'}
            autoComplete="off"
            placeholder="0"
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value)
            }}
          />
        </label>
        {wide ? <Keypad value={amount} extra="." onChange={setAmount} /> : null}
        <label className="field">
          {/* Требует ли заведение номер, без сервера не узнать: просим, но не запрещаем. */}
          <span className="field__label">{t('pos.receipt.label')}</span>
          <input
            className="field__input"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={64}
            value={receiptNumber}
            onChange={(event) => {
              setReceiptNumber(event.target.value)
            }}
          />
        </label>
        {failed ? <Problem>{t('pos.queue.failed')}</Problem> : null}
        <button
          className="till-action till-action--dark till-action--center"
          type="submit"
          disabled={minor === null}
        >
          {t('pos.offline.accept')}
        </button>
      </form>
    </div>
  )
}

/**
 * Чек принят в очередь: сумму баллов не называем, её посчитает сервер.
 *
 * Подпись следит за судьбой ИМЕННО ЭТОГО чека. Связь на острове возвращается через
 * секунды, и застывшее «связи нет» с уже ушедшим чеком — маленькая, но ложь.
 */
export function QueuedStep({
  receiptId,
  queue,
  onNext,
}: {
  receiptId: string
  queue: OfflineQueueState
  onNext: () => void
}): ReactElement {
  const t = useT()
  const sent = !queue.sales.some((item) => item.receiptId === receiptId)
  const stuck = !sent && queue.stuck.some((item) => item.receiptId === receiptId)

  return (
    <div className="till-done">
      <p className="till-done__title" aria-live="polite">
        {sent ? t('pos.queued.sent') : t('pos.queued.title')}
      </p>
      <p className="till-done__text">
        {stuck ? t('pos.queued.stuck') : sent ? t('pos.queued.sentHint') : t('pos.queued.hint')}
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
