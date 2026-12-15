import { useState } from 'react'
import type { ReactElement } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { useT } from '../../shared/i18n/i18n-context'
import { rememberInvite } from '../../shared/invite/pending-invite'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { rememberSelectedVenue } from '../card/hooks'
import { classifyScan, getDetector } from './scanner-support'
import { Camera } from './components/camera'
import { ManualEntry } from './components/manual-entry'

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
