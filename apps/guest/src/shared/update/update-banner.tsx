import { useQuery } from '@tanstack/react-query'
import { useEffect, useState, type ReactElement } from 'react'

import { shouldOfferUpdate } from '@positive/contracts'

import { useT } from '../i18n/i18n-context'
import { findUpdate, getDismissedBuild, installedBuild, setDismissedBuild } from './app-update'
import { installWebRelease, reportReady } from './live-update'

/** Чаще незачем: сборки выходят раз в дни, а сервер и так держит ответ 10 минут. */
const EVERY_MS = 3 * 60 * 60_000
/** Возврат в приложение спрашивает не чаще раза в час: переключаются туда-сюда постоянно. */
const MIN_GAP_MS = 60 * 60_000

/**
 * «Доступна новая версия · Обновить» — только в приложении для Android.
 *
 * ОДНА КНОПКА: новые экраны скачивает и открывает сама оболочка, без установки (владелец
 * 16.12.2026: «если приложение посик просто одна кнопка обновить и все … хотелось бы чтобы
 * было как в посике»). Решение 14.12 — всегда скачивать APK — этим отменено; то, что экраны
 * лежат в телефоне, а не грузятся с сайта, осталось. Образец — плашка кассы POSitive.
 *
 * Сменилась сама оболочка — плашка прямо говорит про установку. «Скачать» там обычная
 * ссылка: Capacitor отдаёт чужой адрес системе, браузер скачивает APK, Android спрашивает «Установить?». «Позже» прячет до следующей сборки.
 * В вебе и без номера сборки не появляется и сервер не спрашивает никогда.
 */
export function UpdateBanner(): ReactElement | null {
  const t = useT()
  const [installed] = useState(installedBuild)
  const [dismissed, setDismissed] = useState(getDismissedBuild)
  const [progress, setProgress] = useState<'idle' | 'loading' | 'failed'>('idle')

  useEffect(() => {
    if (installed !== null) {
      reportReady(installed)
    }
  }, [installed])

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

  if (update.kind === 'apk') {
    return (
      <div className="update-banner" role="status">
        <span className="update-banner__text">{t('update.install')}</span>
        <a className="update-banner__action" href={update.apkUrl}>
          {t('update.download')}
        </a>
        <button className="update-banner__later" type="button" onClick={later}>
          {t('update.later')}
        </button>
      </div>
    )
  }

  const install = (): void => {
    setProgress('loading')
    installWebRelease(update.release).catch(() => {
      setProgress('failed')
    })
  }

  return (
    <div className="update-banner" role="status">
      <span className="update-banner__text">
        {t(progress === 'failed' ? 'update.failed' : 'update.ready')}
      </span>
      <button
        className="update-banner__action"
        disabled={progress === 'loading'}
        type="button"
        onClick={install}
      >
        {t(progress === 'loading' ? 'update.loading' : 'update.action')}
      </button>
      {progress === 'loading' ? null : (
        <button className="update-banner__later" type="button" onClick={later}>
          {t('update.later')}
        </button>
      )}
    </div>
  )
}
