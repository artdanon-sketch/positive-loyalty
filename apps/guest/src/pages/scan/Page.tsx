import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { useT } from '../../shared/i18n/i18n-context'
import { rememberInvite } from '../../shared/invite/pending-invite'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { rememberSelectedVenue, useClaimInvite, useVenueDirectory } from '../card/hooks'
import { classifyScan, getDetector } from './scanner-support'

/**
 * Сканер приложения: QR заведения на столе, ссылка-приглашение друга, промокод.
 * Как у UDS (владелец 16.12.2026): камера с рамкой и «Ввести код вручную».
 *
 * ЧТО ПРИНИМАЕТ. Ссылку вида `?venue=…&src=…` (табличка, Instagram) или `&ref=…`
 * (друг) — тот же разбор, что у адреса при открытии; карта подхватит и скажет
 * «вы вступили». Код из восьми знаков — приглашение или источник: заведение гость
 * выбирает из списка, сначала пробуем как приглашение друга, потом как источник.
 *
 * КАМЕРА — ШТАТНЫМ ДЕТЕКТОРОМ (scanner-support.ts). Нет его или нет разрешения —
 * сразу ручной ввод, без пустой чёрной рамки. В APK камере нужно разрешение
 * CAMERA в манифесте — оно приезжает только с новой сборкой APK.
 *
 * `?manual=1` — сразу ручной ввод: так открывает строка «Ввести промокод» профиля.
 */
const SCAN_INTERVAL_MS = 150

export function Page(): ReactElement {
  const t = useT()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [manual, setManual] = useState(params.get('manual') === '1' || getDetector() === undefined)
  const [code, setCode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handle = (raw: string): void => {
    const result = classifyScan(raw)
    if (result.kind === 'link') {
      rememberInvite(result.invite)
      void navigate('/', { replace: true })
    } else if (result.kind === 'code') {
      setCode(result.code)
      setManual(true)
      setError(null)
    } else {
      setManual(true)
      setError(t('scan.unknown'))
    }
  }

  return (
    <main className={`scan${manual ? ' scan--manual' : ''}`}>
      <ScreenHead title={t('scan.title')} back />

      {manual ? (
        <ManualEntry
          initialCode={code}
          error={error}
          onLink={handle}
          onError={setError}
          onDone={(tenantId) => {
            rememberSelectedVenue(tenantId)
            void navigate('/', { replace: true })
          }}
        />
      ) : (
        <>
          <Camera
            onFound={handle}
            onFail={() => {
              setManual(true)
              setError(t('scan.denied'))
            }}
          />
          <button
            className="scan__manual"
            type="button"
            onClick={() => {
              setManual(true)
            }}
          >
            {t('scan.manual')}
          </button>
        </>
      )}
    </main>
  )
}

function Camera({
  onFound,
  onFail,
}: {
  onFound: (raw: string) => void
  onFail: () => void
}): ReactElement {
  const t = useT()
  const video = useRef<HTMLVideoElement>(null)
  // Колбэки в ref: в зависимостях эффекта камера пересоздавалась бы на каждый рендер.
  const handlers = useRef({ onFound, onFail })

  useEffect(() => {
    handlers.current = { onFound, onFail }
  }, [onFound, onFail])

  useEffect(() => {
    const Detector = getDetector()
    let stream: MediaStream | null = null
    let timer: number | null = null
    let stopped = false

    const stop = (): void => {
      stopped = true
      if (timer !== null) {
        window.clearInterval(timer)
      }
      stream?.getTracks().forEach((track) => {
        track.stop()
      })
    }

    const start = async (): Promise<void> => {
      const element = video.current
      if (Detector === undefined || element === null) {
        handlers.current.onFail()
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (stopped) {
          stop()
          return
        }
        element.srcObject = stream
        await element.play()
        const detector = new Detector({ formats: ['qr_code'] })
        // Один кадр за раз: на слабом Android detect дольше интервала, и без флага
        // распознавания копились бы в очередь и грели телефон.
        let busy = false
        timer = window.setInterval(() => {
          if (busy || element.readyState < 2) {
            return
          }
          busy = true
          detector
            .detect(element)
            .then((found) => {
              const first = found[0]
              if (first !== undefined && !stopped) {
                // Сразу стоп: второй кадр с тем же кодом — второй запрос.
                stop()
                handlers.current.onFound(first.rawValue)
              }
            })
            .catch(() => {
              // Неудачный кадр — не повод гасить камеру: следующий будет чётче.
            })
            .finally(() => {
              busy = false
            })
        }, SCAN_INTERVAL_MS)
      } catch {
        handlers.current.onFail()
      }
    }

    void start()
    return stop
  }, [])

  return (
    <div className="scan__camera">
      <video className="scan__video" ref={video} muted playsInline />
      <p className="scan__hint">{t('scan.hint')}</p>
      <span className="scan__frame" aria-hidden="true" />
    </div>
  )
}

function ManualEntry({
  initialCode,
  error,
  onLink,
  onError,
  onDone,
}: {
  initialCode: string | null
  error: string | null
  onLink: (raw: string) => void
  onError: (message: string | null) => void
  onDone: (tenantId: string) => void
}): ReactElement {
  const t = useT()
  const claim = useClaimInvite()
  const [value, setValue] = useState(initialCode ?? '')
  const [tenantId, setTenantId] = useState('')
  const parsed = classifyScan(value)
  // Список заведений нужен, только когда введён код: ссылка сама знает заведение.
  const directory = useVenueDirectory(parsed.kind === 'code')
  const venues = directory.data?.items ?? []

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (parsed.kind !== 'code') {
      onLink(value)
      return
    }
    if (tenantId === '') {
      onError(t('scan.pickVenue'))
      return
    }
    // Код не говорит, чей он: сначала как приглашение друга, не вышло — как источник.
    claim.mutate(
      { kind: 'referral', tenantId, code: parsed.code },
      {
        onSuccess: () => {
          onDone(tenantId)
        },
        onError: () => {
          claim.mutate(
            { kind: 'channel', tenantId, code: parsed.code },
            {
              onSuccess: () => {
                onDone(tenantId)
              },
              onError: () => {
                onError(t('scan.codeRejected'))
              },
            },
          )
        },
      },
    )
  }

  return (
    <form className="scan__form" onSubmit={submit}>
      <label className="field">
        <span className="field__label">{t('scan.manualLabel')}</span>
        <input
          className="field__input"
          value={value}
          autoFocus
          autoCapitalize="characters"
          autoComplete="off"
          placeholder={t('scan.manualPlaceholder')}
          onChange={(event) => {
            setValue(event.target.value)
            onError(null)
          }}
        />
      </label>

      {parsed.kind === 'code' ? (
        <label className="field">
          <span className="field__label">{t('scan.venue')}</span>
          <select
            className="field__input"
            value={tenantId}
            onChange={(event) => {
              setTenantId(event.target.value)
              onError(null)
            }}
          >
            <option value="">{t('scan.venuePick')}</option>
            {venues.map((venue) => (
              <option key={venue.tenantId} value={venue.tenantId}>
                {venue.brandName}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {error === null ? null : (
        <p className="scan__error" role="alert">
          {error}
        </p>
      )}

      <button
        className="scan__submit"
        type="submit"
        disabled={value.trim() === '' || claim.isPending}
      >
        {claim.isPending ? t('scan.sending') : t('scan.submit')}
      </button>
      <p className="scan__note">{t('scan.manualHint')}</p>
    </form>
  )
}
