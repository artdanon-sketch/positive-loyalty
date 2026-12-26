import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n/i18n-context'
import { BottomSheet } from '../../../shared/sheet/bottom-sheet'
import { useSheet } from '../../../shared/sheet/use-sheet'
import { useBrightScreen } from '../../../shared/native/bright-screen'
import { useSession } from '../../../shared/session/session-context'
import { watchDiscount } from '../discount-watch'
import { useCardCode, useQrToken } from '../hooks'
import { usePointsQuestion } from '../use-points-question'
import { PointsChoice } from './points-choice'
import { QrCode } from './qr-code'

const CODE_SHEET = 'code'

/** «482173» → «482 173»: шесть цифр подряд кассир на слух сбивает, по три — нет. */
const formatCardCode = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`

/**
 * «Показать код на кассе» — кнопка и лист снизу: крупный QR для сканера, а для кассы без
 * сканера — шесть цифр. Под ними — «Коплю / Трачу» (владелец 26.12.2026).
 *
 * СНАЧАЛА ВЫБОР, ПОТОМ КОД. Владелец 26.12.2026: «сначала должна мигать приятно стрелка, а сам
 * код должен быть замазан, чтобы стрелка показывала что сделать с баллами». Выбрал в этот
 * визит — код открыт сразу. Выбирать не из чего или выбор не сохранился — код не прячем.
 *
 * НА ГЛАВНОЙ ТОЖЕ КНОПКА, А НЕ ЖИВОЙ QR: прочти кассир код с карты, вопроса гость не увидел бы.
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
export function CodeSheet({
  venueId,
  withPoints = true,
}: {
  venueId: string | null
  /** false — в заведении только карточка посещений: ни копить, ни тратить нечего. */
  withPoints?: boolean
}): ReactElement {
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
          <span className="code-button__hint">
            {t(withPoints ? 'code.openHint' : 'code.openHintPlain')}
          </span>
        </span>
      </button>
      {open ? <Sheet venueId={withPoints ? venueId : null} onClose={close} /> : null}
    </>
  )
}

/** «Показать код на кассе» на карточке спецпредложения: тот же лист, своя кнопка. */
export function OfferCodeButton({
  name,
  venueId,
}: {
  name: string
  venueId: string
}): ReactElement {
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
      {open ? <Sheet venueId={venueId} onClose={close} /> : null}
    </>
  )
}

function Sheet({
  venueId,
  onClose,
}: {
  /** Чьи баллы гость копит или тратит; null — заведений ещё нет, спрашивать не о чем. */
  venueId: string | null
  onClose: () => void
}): ReactElement {
  const t = useT()
  const code = useCardCode(true)
  // Токен — только запасной: цифры не пришли. Раньше он грузился с картой и
  // обновлялся каждые четыре с половиной минуты ради QR, которого теперь нет.
  // Прежние цифры ещё живы — один сорвавшийся опрос их не прячет.
  const failed = code.isError && code.data === undefined
  const qr = useQrToken(failed)
  useBrightScreen()

  const question = usePointsQuestion(venueId)
  const [answered, setAnswered] = useState(question.intent !== null)
  // Нажал — код закрыт, пока выбор не дошёл до сервера: касса читает его вместе с кодом.
  const [sending, setSending] = useState(false)
  const covered =
    question.loading || (question.asked && !answered && (question.intent === null || sending))

  const owner = useSession().session?.guest.id
  useEffect(() => {
    if (owner !== undefined) {
      watchDiscount(owner)
    }
  }, [owner])

  const ready = !code.expired && (code.data !== undefined || (failed && qr.isSuccess))

  return (
    <BottomSheet title={t('code.title')} sub={t('code.sub')} onClose={onClose}>
      <div
        className={[
          'sheet__qr',
          code.data === undefined ? '' : 'sheet__qr--digits',
          covered ? 'sheet__qr--covered' : '',
        ].join(' ')}
      >
        {/* В QR — шесть цифр (втрое меньше точек, см. qr-code.tsx). Цифры не пришли —
              запасной токен: плотнее, но касса его читает так же. */}
        {ready ? (
          <div className="sheet__code" aria-hidden={covered}>
            <QrCode value={code.data?.code ?? qr.data?.token ?? ''} label={t('card.qr.alt')} />
          </div>
        ) : code.expired ? (
          <p className="sheet__hint sheet__hint--error">{t('card.qr.expired')}</p>
        ) : failed && qr.isError ? (
          <p className="sheet__hint sheet__hint--error">{t('card.qr.error')}</p>
        ) : (
          <p className="sheet__hint">{t('card.qr.loading')}</p>
        )}
        {ready && covered && question.asked ? (
          <div className="code-cover">
            <p className="code-cover__text">{t('choice.first')}</p>
            <ArrowDown />
          </div>
        ) : null}
      </div>

      {code.expired ? null : failed ? (
        // Цифры не пришли — QR всё равно работает; говорим тихо, без тревоги.
        <p className="sheet__hint">{t('card.qr.error')}</p>
      ) : code.data === undefined ? (
        <p className="sheet__hint">{t('card.qr.loading')}</p>
      ) : (
        <>
          <b
            className={covered ? 'sheet__digits sheet__digits--covered' : 'sheet__digits'}
            aria-label={t('card.qr.code')}
            aria-hidden={covered}
            data-numeric=""
          >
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

      {question.asked ? (
        <PointsChoice
          intent={question.intent}
          earns={question.earns}
          open={!covered}
          onSend={() => {
            setSending(covered)
          }}
          onAnswer={() => {
            setAnswered(true)
          }}
        />
      ) : null}
    </BottomSheet>
  )
}

/** Мигающая стрелка от закрытого кода к вопросу под ним. */
function ArrowDown(): ReactElement {
  return (
    <svg className="code-cover__arrow" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="24" />
      <path d="M24 12v23M14 25.5L24 35.5l10-10" />
    </svg>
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
