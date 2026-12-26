import { useEffect, useRef } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { useT } from '../i18n/i18n-context'

/**
 * Лист снизу: код для кассы, QR для другого телефона.
 *
 * ЛИСТ — ШАГ В ИСТОРИИ (`location.state.sheet`): системное «назад» Android, жест и
 * кнопка браузера закрывают лист, а не приложение (владелец 15.12.2026). «Готово» и
 * Escape тоже идут назад — иначе в истории осталась бы лишняя запись с открытым листом.
 *
 * ЛИСТ МОДАЛЬНЫЙ ПО-НАСТОЯЩЕМУ: Tab ходит только по листу, страница под ним не
 * прокручивается, Escape и «Готово» закрывают и возвращают фокус на кнопку.
 *
 * РИСУЕТСЯ В КОНЦЕ СТРАНИЦЫ, а не там, где кнопка: карта заведения держит свой слой
 * (`isolation`), и открытый с неё лист уходил под нижнее меню вместе с «Готово».
 */

export function BottomSheet({
  head,
  title,
  sub,
  onClose,
  close,
  children,
}: {
  /** Над заголовком: ход опроса. */
  head?: ReactNode
  title: string
  sub?: string
  onClose: () => void
  /** Главная кнопка — своя, внутри листа; тогда закрывает тихая с этой подписью. */
  close?: string
  children: ReactNode
}): ReactElement {
  const t = useT()
  const done = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  // Фокус — на «Готово»: читалка экрана сразу внутри листа. Escape закрывает,
  // Tab по кругу внутри листа, страница под затемнением не прокручивается.
  useEffect(() => {
    // Кнопка внизу: без запрета прокрутки длинный лист открылся бы с конца, без заголовка.
    done.current?.focus({ preventScroll: true })
    const scroll = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose()
        return
      }
      if (event.key === 'Tab' && panel.current !== null) {
        trapTab(event, panel.current)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = scroll
    }
  }, [onClose])

  return createPortal(
    <div
      className="sheet"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        ref={panel}
        className="sheet__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheet-title"
      >
        <span className="sheet__grab" aria-hidden="true" />
        {head}
        <h2 className="sheet__title" id="sheet-title">
          {title}
        </h2>
        {sub === undefined ? null : <p className="sheet__sub">{sub}</p>}

        {children}

        <button
          ref={done}
          className={close === undefined ? 'sheet__done' : 'sheet__later'}
          type="button"
          onClick={onClose}
        >
          {close ?? t('code.done')}
        </button>
      </div>
    </div>,
    document.body,
  )
}

/** Tab с последнего элемента листа — на первый, Shift+Tab с первого — на последний. */
function trapTab(event: KeyboardEvent, panel: HTMLElement): void {
  const focusable = [
    ...panel.querySelectorAll<HTMLElement>('button, [href], input, textarea, [tabindex]'),
  ]
  const first = focusable[0]
  const last = focusable.at(-1)
  if (first === undefined || last === undefined) {
    return
  }
  const active = document.activeElement
  if (event.shiftKey ? active === first || !panel.contains(active) : active === last) {
    event.preventDefault()
    ;(event.shiftKey ? last : first).focus()
  } else if (!panel.contains(active)) {
    event.preventDefault()
    first.focus()
  }
}
