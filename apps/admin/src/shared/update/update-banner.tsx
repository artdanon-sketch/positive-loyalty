import { useQuery } from '@tanstack/react-query'
import { useState, type ReactElement } from 'react'

import { shouldOfferUpdate, type WebReleaseResponse } from '@positive/contracts'

import { useT } from '../i18n'
import { findUpdate, getDismissedBuild, installedBuild, setDismissedBuild } from './app-update'
import { installWebRelease } from './live-update'

/** Чаще незачем: сборки выходят раз в дни, а сервер и так держит ответ 10 минут. */
const EVERY_MS = 3 * 60 * 60_000
/** Возврат в приложение спрашивает не чаще раза в час: переключаются туда-сюда постоянно. */
const MIN_GAP_MS = 60 * 60_000

/**
 * «Доступна новая версия · Обновить» в приложениях «Владелец» и «Касса» для Android.
 *
 * Близнец плашки карты гостя (`apps/guest/src/shared/update/update-banner.tsx`, там же —
 * почему так и решения владельца 14 и 16.12.2026). Общего React-пакета у фронтов нет,
 * поэтому копия; правишь одну — поправь и другую.
 *
 * «Обновить» меняет экраны без установки; «Скачать» (сменилась оболочка) — обычная ссылка
 * на APK: браузер скачивает, Android спрашивает «Установить?», подтверждает человек.
 */
export function UpdateBanner(): ReactElement | null {
  const t = useT()
  const [installed] = useState(installedBuild)
  const [dismissed, setDismissed] = useState(getDismissedBuild)
  const [progress, setProgress] = useState<'idle' | 'loading' | 'failed'>('idle')

  // Опрос — средствами TanStack Query: при запуске, при возврате в приложение
  // (не чаще раза в час — staleTime) и раз в три часа. Таймер в фоне не идёт.
  const { data: update } = useQuery({
    queryKey: ['app-release'],
    queryFn: () => (installed === null ? null : findUpdate(installed)),
    enabled: installed !== null,
    staleTime: MIN_GAP_MS,
    refetchInterval: EVERY_MS,
    refetchOnWindowFocus: true,
  })

  if (installed === null || !update || !shouldOfferUpdate(installed, update.build, dismissed)) {
    return null
  }

  const later = (): void => {
    setDismissedBuild(update.build)
    setDismissed(update.build)
  }

  const install = (release: WebReleaseResponse): void => {
    setProgress('loading')
    installWebRelease(release).catch(() => {
      setProgress('failed')
    })
  }

  return (
    <div className="update-banner" role="status">
      <span className="update-banner__text">
        {t(
          update.kind === 'apk'
            ? 'update.install'
            : progress === 'failed'
              ? 'update.failed'
              : 'update.ready',
        )}
      </span>
      {update.kind === 'apk' ? (
        <a className="update-banner__action" href={update.apkUrl}>
          {t('update.download')}
        </a>
      ) : (
        <button
          className="update-banner__action"
          disabled={progress === 'loading'}
          type="button"
          onClick={() => {
            install(update.release)
          }}
        >
          {t(progress === 'loading' ? 'update.loading' : 'update.action')}
        </button>
      )}
      {progress === 'loading' ? null : (
        <button className="update-banner__later" type="button" onClick={later}>
          {t('update.later')}
        </button>
      )}
    </div>
  )
}
