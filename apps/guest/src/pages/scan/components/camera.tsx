import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { useT } from '../../../shared/i18n/i18n-context'
import { getDetector } from '../scanner-support'

/** Как часто заглядываем в кадр: ~7 раз в секунду хватает и не греет телефон. */
const SCAN_INTERVAL_MS = 150

/**
 * Прозрачная картинка вместо кадра. Без неё Android WebView, пока камера запускается, рисует
 * на месте <video> свою серую «плей» — гость принимал её за просмотр ролика (25.12.2026).
 */
const NO_POSTER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

export function Camera({
  onFound,
  onFail,
}: {
  onFound: (raw: string) => void
  onFail: () => void
}): ReactElement {
  const t = useT()
  const video = useRef<HTMLVideoElement>(null)
  // Пока кадра нет, видео не видно: вместо него тёмный фон и «Включаем камеру…».
  const [live, setLive] = useState(false)
  const show = (): void => {
    setLive(true)
  }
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
      <video
        className={live ? 'scan__video' : 'scan__video scan__video--waiting'}
        ref={video}
        poster={NO_POSTER}
        onLoadedData={show}
        onPlaying={show}
        muted
        playsInline
      />
      {live ? null : (
        <p className="scan__starting" role="status">
          {t('scan.starting')}
        </p>
      )}
      <p className="scan__hint">{t('scan.hint')}</p>
      <span className="scan__frame" aria-hidden="true" />
    </div>
  )
}
