import { useEffect, useId, useRef } from 'react'
import type { KeyboardEvent, ReactElement, ReactNode } from 'react'

import { useT } from '../i18n'

/**
 * Лист поверх экрана: на телефоне снизу, на компьютере окном.
 * Закрывается Esc и нажатием мимо; фокус не уходит под него и возвращается, откуда пришёл.
 */
export function Sheet({
  title,
  onClose,
  anchored = false,
  children,
}: {
  title: string
  onClose: () => void
  /** На компьютере — под кнопкой заведения, а не посреди экрана. */
  anchored?: boolean
  children: ReactNode
}): ReactElement {
  const t = useT()
  const titleId = useId()
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const before = document.activeElement
    ref.current?.focus()

    return () => {
      if (before instanceof HTMLElement) {
        before.focus()
      }
    }
  }, [])

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }

    const items = ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')
    const first = items?.[0]
    const last = items?.[items.length - 1]

    if (event.key !== 'Tab' || first === undefined || last === undefined) {
      return
    }

    const edge = event.shiftKey ? first : last
    if (document.activeElement === edge || document.activeElement === ref.current) {
      event.preventDefault()
      ;(event.shiftKey ? last : first).focus()
    }
  }

  return (
    <>
      <button
        className="sheet__scrim"
        type="button"
        tabIndex={-1}
        aria-label={t('common.close')}
        onClick={onClose}
      />
      <div
        ref={ref}
        className={anchored ? 'sheet sheet--anchored' : 'sheet'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <h2 className="overview__title" id={titleId}>
          {title}
        </h2>
        {children}
      </div>
    </>
  )
}
