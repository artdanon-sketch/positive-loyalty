import type { GuestHistoryEntry } from '@positive/contracts'
import { useEffect, useRef } from 'react'
import type { CSSProperties, KeyboardEvent, ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router-dom'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { useGoBack } from '../../../shared/navigation/go-back'
import { useNewDiscount } from '../discount-watch'

/**
 * «Вы получили скидку» — на весь экран, как только касса провела чек с оплатой баллами.
 *
 * НАД ЛЮБЫМ ЭКРАНОМ, а не внутри листа с кодом: лист гость мог закрыть, пока кассир считает.
 */
export function DiscountMoment(): ReactElement | null {
  const { discount, dismiss } = useNewDiscount()

  return discount === null ? null : <Moment key={discount.id} entry={discount} onClose={dismiss} />
}

/** Конфетти: куда летит, насколько крутится и когда — разлёт ровный, без случайных чисел. */
const CONFETTI = Array.from({ length: 24 }, (_, index) => {
  const angle = (index / 24) * 2 * Math.PI
  const far = 120 + (index % 4) * 26

  return {
    '--x': `${String(Math.round(Math.cos(angle) * far))}px`,
    '--y': `${String(Math.round(Math.sin(angle) * far))}px`,
    '--turn': `${String((index % 2 === 0 ? 1 : -1) * (180 + index * 20))}deg`,
    '--wait': `${String(250 + (index % 5) * 40)}ms`,
  } as CSSProperties
})

function Moment({
  entry,
  onClose,
}: {
  entry: GuestHistoryEntry
  onClose: () => void
}): ReactElement {
  const t = useT()
  const format = useFormat()
  const done = useRef<HTMLButtonElement>(null)
  const goBack = useGoBack()
  const sheet = (useLocation().state as { sheet?: unknown } | null)?.sheet

  // Код отработал — его лист закрываем. Потом фокус: закрываясь, лист отдаёт его своей кнопке.
  const closing = useRef(false)
  useEffect(() => {
    if (sheet === undefined) {
      done.current?.focus()
    } else if (!closing.current) {
      closing.current = true
      goBack()
    }
  }, [sheet, goBack])

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      onClose()
    } else if (event.key === 'Tab') {
      // Кнопка одна: фокусу некуда уходить, под поздравлением — закрытая страница.
      event.preventDefault()
    }
  }

  return createPortal(
    <div
      className="discount"
      role="dialog"
      aria-modal="true"
      aria-labelledby="discount-title"
      aria-describedby="discount-hint"
      onKeyDown={onKeyDown}
    >
      <div className="discount__card">
        <div className="discount__burst" aria-hidden="true">
          {CONFETTI.map((style, index) => (
            <i key={index} style={style} />
          ))}
          <svg className="discount__check" viewBox="0 0 96 96">
            <circle cx="48" cy="48" r="44" />
            <path d="M29 49.5l13 13 25-28" pathLength="1" />
          </svg>
        </div>
        <h2 className="discount__title" id="discount-title">
          {t('discount.title')}
        </h2>
        <b className="discount__amount" data-numeric="">
          {`−${format.bahtShort(Math.abs(entry.points))}`}
        </b>
        <p className="discount__hint" id="discount-hint">
          {entry.basisAmount === null
            ? entry.venue
            : t('discount.hint')
                .replace('{total}', format.bahtShort(entry.basisAmount))
                .replace('{venue}', () => entry.venue)}
        </p>
        <button ref={done} className="sheet__done" type="button" onClick={onClose}>
          {t('discount.done')}
        </button>
      </div>
    </div>,
    document.body,
  )
}
