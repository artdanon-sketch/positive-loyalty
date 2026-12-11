import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import type { GuestQrToken } from '@positive/contracts'

import { useT } from '../../../shared/i18n/i18n-context'
import { useCardCode, useQrToken } from '../hooks'
import { QrCode } from './qr-code'

/** «482173» → «482 173»: шесть цифр подряд кассир на слух сбивает, по три — нет. */
const formatCardCode = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`

/**
 * «Показать код на кассе» — кнопка под картой и лист снизу (вид A+C, 12.12.2026):
 * крупный QR для сканера, а для кассы без сканера — шесть цифр.
 *
 * QR-ТОКЕН ГРУЗИТСЯ ВМЕСТЕ С КАРТОЙ, ещё до нажатия: лист должен
 * открыться с готовым кодом, гость стоит у стойки.
 *
 * ШЕСТЬ ЦИФР — ОТДЕЛЬНЫМ НАЖАТИЕМ В ЛИСТЕ («Нет сканера? Показать цифры»), как
 * решили в ревью круга 1 (О1): код короткий, и чем меньше живых кодов, тем
 * бесполезнее перебор. QR показывают куда чаще, чем диктуют цифры.
 *
 * ЛИСТ МОДАЛЬНЫЙ ПО-НАСТОЯЩЕМУ: Tab ходит только по листу, страница под ним не
 * прокручивается, Escape и «Готово» закрывают и возвращают фокус на кнопку.
 */
export function CodeSheet(): ReactElement {
  const t = useT()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  // Один наблюдатель на карту и лист: токен обновляется по таймеру и к нажатию
  // уже готов; второй наблюдатель в листе перезапрашивал бы его при открытии.
  const qr = useQrToken()
  // Стабильная ссылка: опрос кошелька перерисовывает страницу, и новая функция
  // заново ставила бы фокус на «Готово» посреди чтения кода.
  const close = useCallback(() => {
    setOpen(false)
    trigger.current?.focus()
  }, [])

  return (
    <>
      <button
        ref={trigger}
        className="code-button"
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true)
        }}
      >
        <QrGlyph />
        <span className="code-button__text">
          <b className="code-button__title">{t('code.open')}</b>
          <span className="code-button__hint">{t('code.openHint')}</span>
        </span>
      </button>
      {open ? <Sheet qr={qr} onClose={close} /> : null}
    </>
  )
}

function Sheet({
  qr,
  onClose,
}: {
  qr: UseQueryResult<GuestQrToken, Error>
  onClose: () => void
}): ReactElement {
  const t = useT()
  const [digits, setDigits] = useState(false)
  const code = useCardCode(digits)
  const done = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  // Фокус — на «Готово»: читалка экрана сразу внутри листа. Escape закрывает,
  // Tab по кругу внутри листа, страница под затемнением не прокручивается.
  useEffect(() => {
    done.current?.focus()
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

  return (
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
        aria-labelledby="code-title"
      >
        <span className="sheet__grab" aria-hidden="true" />
        <h2 className="sheet__title" id="code-title">
          {t('code.title')}
        </h2>
        <p className="sheet__sub">{t('code.sub')}</p>

        <div className="sheet__qr">
          {qr.isPending ? (
            <p className="sheet__hint">{t('card.qr.loading')}</p>
          ) : qr.isError ? (
            <p className="sheet__hint sheet__hint--error">{t('card.qr.error')}</p>
          ) : (
            <QrCode value={qr.data.token} label={t('card.qr.alt')} />
          )}
        </div>

        {!digits ? (
          <button
            className="sheet__reveal"
            type="button"
            onClick={() => {
              setDigits(true)
            }}
          >
            {t('code.showDigits')}
          </button>
        ) : code.isError ? (
          // Цифры не пришли — QR всё равно работает; говорим тихо, без тревоги.
          <p className="sheet__hint">{t('card.qr.error')}</p>
        ) : code.data === undefined ? (
          <p className="sheet__hint">{t('card.qr.loading')}</p>
        ) : (
          <>
            <b className="sheet__digits" aria-label={t('card.qr.code')} data-numeric="">
              {formatCardCode(code.data.code)}
            </b>
            <p className="sheet__hint">
              {t('code.timer').replace(
                '{min}',
                String(Math.max(1, Math.ceil(code.data.expiresIn / 60))),
              )}
            </p>
          </>
        )}

        <button ref={done} className="sheet__done" type="button" onClick={onClose}>
          {t('code.done')}
        </button>
      </div>
    </div>
  )
}

/** Tab с последнего элемента листа — на первый, Shift+Tab с первого — на последний. */
function trapTab(event: KeyboardEvent, panel: HTMLElement): void {
  const focusable = [...panel.querySelectorAll<HTMLElement>('button, [href], input, [tabindex]')]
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

/** Значок QR на кнопке: рисунок, не код — сканер его не прочтёт. */
function QrGlyph(): ReactElement {
  return (
    <svg className="code-button__glyph" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      />
      <path
        d="M6 6h1v1H6zM17 6h1v1h-1zM6 17h1v1H6zM14 14h3v3h-3zM18 18h3v3h-3zM18 14h3v2h-3zM14 18h2v3h-2z"
        fill="currentColor"
      />
    </svg>
  )
}
