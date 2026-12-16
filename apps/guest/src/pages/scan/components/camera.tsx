import { useEffect, useRef } from 'react'
import type { ReactElement } from 'react'
import { useT } from '../../../shared/i18n/i18n-context'
import { getDetector } from '../scanner-support'

/** Как часто заглядываем в кадр: ~7 раз в секунду хватает и не греет телефон. */
const SCAN_INTERVAL_MS = 150

export function Camera({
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
