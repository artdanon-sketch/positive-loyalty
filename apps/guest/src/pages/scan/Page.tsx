import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { useT } from '../../shared/i18n/i18n-context'
import { rememberInvite } from '../../shared/invite/pending-invite'
import { rememberSiteLink } from '../../shared/site-link/pending-site-link'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { telegramCanScan, telegramScan } from '../../shared/telegram/mini-app'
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
 * ВНУТРИ TELEGRAM — сканер самого Telegram: камеру во вебвью дают не все его версии.
 *
 * `?manual=1` — сразу ручной ввод: так открывает строка «Ввести промокод» профиля.
 */

export function Page(): ReactElement {
  const t = useT()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  // В Telegram сканирует сам Telegram: его окно всплывает поверх, под ним — ручной ввод.
  const [telegramScanner] = useState(telegramCanScan)
  const wantsManual = params.get('manual') === '1'
  const [manual, setManual] = useState(
    telegramScanner || wantsManual || getDetector() === undefined,
  )
  const [code, setCode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handle = (raw: string): void => {
    const result = classifyScan(raw)
    if (result.kind === 'site') {
      rememberSiteLink(result.code)
      void navigate('/link', { replace: true })
    } else if (result.kind === 'link') {
      rememberInvite(result.invite)
      void navigate('/', { replace: true })
    } else if (result.kind === 'code') {
      setCode(result.code)
      setManual(true)
      setError(null)
    } else {
      setManual(true)
      setError(t(result.kind === 'own' ? 'scan.own' : 'scan.unknown'))
    }
  }

  const openTelegramScanner = (): void => {
    telegramScan(t('scan.hint'), handle)
  }

  const opened = useRef(false)
  useEffect(() => {
    if (telegramScanner && !wantsManual && !opened.current) {
      opened.current = true
      openTelegramScanner()
    }
  })

  return (
    <main className={`scan${manual ? ' scan--manual' : ''}`}>
      <ScreenHead title={t('scan.title')} back />

      {telegramScanner ? (
        <button className="scan__telegram" type="button" onClick={openTelegramScanner}>
          {t('scan.camera')}
        </button>
      ) : null}

      {manual ? (
        <ManualEntry
          // Код прочитан, пока ввод уже на экране (сканер Telegram), — начать с него.
          key={code ?? ''}
          autoFocus={!telegramScanner}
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
