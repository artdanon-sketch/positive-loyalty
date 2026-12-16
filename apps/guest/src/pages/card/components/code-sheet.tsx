import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n/i18n-context'
import { BottomSheet } from '../../../shared/sheet/bottom-sheet'
import { useSheet } from '../../../shared/sheet/use-sheet'
import { useBrightScreen } from '../../../shared/native/bright-screen'
import { useCardCode, useQrToken } from '../hooks'
import { QrCode } from './qr-code'

const CODE_SHEET = 'code'

/** «482173» → «482 173»: шесть цифр подряд кассир на слух сбивает, по три — нет. */
const formatCardCode = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`

/**
 * «Показать код на кассе» — кнопка нового гостя, у которого заведений ещё нет, и лист
 * снизу: крупный QR для сканера, а для кассы без сканера — шесть цифр.
 *
 * В QR — ШЕСТЬ ЦИФР КОДА КАРТЫ (16.12.2026, qr-code.tsx): они же под QR. Подписанный
 * токен запрашивается, только если цифры не пришли, — запасной QR.
 *
 * ШЕСТЬ ЦИФР — СРАЗУ ПОД QR. Владелец 15.12.2026: «под кюаром всегда должны быть
 * цифры чтобы не нажимать на кнопку нет сканера». Прежнее решение ревью круга 1
 * (О1 — цифры отдельным нажатием, чтобы живых кодов было меньше) отменено им же:
 * у кассы без сканера лишнее нажатие стоит дороже. Код по-прежнему живёт в памяти
 * API, гаснет после «Найти» на кассе и обновляется сам (CARD_CODE_REFRESH_MS).
 */
export function CodeSheet(): ReactElement {
  const t = useT()
  const { open, show, close, trigger } = useSheet(CODE_SHEET)

  return (
    <>
      <button
        ref={trigger}
        className="code-button"
        type="button"
        aria-haspopup="dialog"
        onClick={show}
      >
        <QrGlyph />
        <span className="code-button__text">
          <b className="code-button__title">{t('code.open')}</b>
          <span className="code-button__hint">{t('code.openHint')}</span>
        </span>
      </button>
      {open ? <Sheet onClose={close} /> : null}
    </>
  )
}

/** «Показать код на кассе» на карточке спецпредложения: тот же лист, своя кнопка. */
export function OfferCodeButton({ name }: { name: string }): ReactElement {
  const t = useT()
  const { open, show, close, trigger } = useSheet(name)

  return (
    <>
      <button
        ref={trigger}
        className="offer__button"
        type="button"
        aria-haspopup="dialog"
        onClick={show}
      >
        {t('code.open')}
      </button>
      {open ? <Sheet onClose={close} /> : null}
    </>
  )
}

/**
 * Код прямо на карте (макет 3, владелец 16.12.2026): QR и шесть цифр видны сразу и
 * обновляются сами. Нажал — тот же лист во весь экран: крупно, белым, ярко.
 *
 * Код ещё не пришёл или не пришёл вовсе — на его месте та же кнопка словами: лист по ней
 * попробует запасной токен.
 */
export function CodeOnCard(): ReactElement {
  const t = useT()
  const { open, show, close, trigger } = useSheet(CODE_SHEET)
  const { data, expired } = useCardCode(true)
  const code = expired ? undefined : data?.code

  return (
    <>
      <button
        ref={trigger}
        className="card-code"
        type="button"
        aria-haspopup="dialog"
        aria-label={
          code === undefined ? t('code.open') : `${t('code.open')}: ${formatCardCode(code)}`
        }
        onClick={show}
      >
        {code === undefined ? (
          <>
            <QrGlyph />
            <span className="card-code__wait">{t(expired ? 'card.qr.expired' : 'code.open')}</span>
          </>
        ) : (
          <>
            <QrCode value={code} label={t('card.qr.alt')} size={120} />
            <b className="card-code__digits" data-numeric="">
              {formatCardCode(code)}
            </b>
          </>
        )}
      </button>
      {open ? <Sheet onClose={close} /> : null}
    </>
  )
}

function Sheet({ onClose }: { onClose: () => void }): ReactElement {
  const t = useT()
  const code = useCardCode(true)
  // Токен — только запасной: цифры не пришли. Раньше он грузился с картой и
  // обновлялся каждые четыре с половиной минуты ради QR, которого теперь нет.
  // Прежние цифры ещё живы — один сорвавшийся опрос их не прячет.
  const failed = code.isError && code.data === undefined
  const qr = useQrToken(failed)
  useBrightScreen()

  return (
    <BottomSheet title={t('code.title')} sub={t('code.sub')} onClose={onClose}>
      <div className="sheet__qr">
        {/* В QR — шесть цифр (втрое меньше точек, см. qr-code.tsx). Цифры не пришли —
              запасной токен: плотнее, но касса его читает так же. */}
        {code.expired ? (
          <p className="sheet__hint sheet__hint--error">{t('card.qr.expired')}</p>
        ) : code.data !== undefined ? (
          <QrCode value={code.data.code} label={t('card.qr.alt')} />
        ) : failed && qr.isSuccess ? (
          <QrCode value={qr.data.token} label={t('card.qr.alt')} />
        ) : failed && qr.isError ? (
          <p className="sheet__hint sheet__hint--error">{t('card.qr.error')}</p>
        ) : (
          <p className="sheet__hint">{t('card.qr.loading')}</p>
        )}
      </div>

      {code.expired ? null : failed ? (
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
    </BottomSheet>
  )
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
