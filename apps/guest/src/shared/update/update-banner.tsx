import { useQuery } from '@tanstack/react-query'
import { useState, type ReactElement } from 'react'

import { shouldOfferUpdate } from '@positive/contracts'

import { useT } from '../i18n/i18n-context'
import {
  fetchLatestRelease,
  getDismissedBuild,
  installedBuild,
  setDismissedBuild,
} from './app-update'

/** Чаще незачем: сборки выходят раз в дни, а сервер и так держит ответ 10 минут. */
const EVERY_MS = 3 * 60 * 60_000
/** Возврат в приложение спрашивает не чаще раза в час: переключаются туда-сюда постоянно. */
const MIN_GAP_MS = 60 * 60_000

/**
 * «Доступна новая версия · Обновить» — только в приложении для Android.
 *
 * Владелец 14.12.2026 выбрал именно так, а не «грузить веб-часть с сайта»: приложение
 * само узнаёт о новом APK и предлагает скачать, установку человек подтверждает сам.
 * Образец — плашка кассы POSitive (UpdateBanner.tsx бэк-офиса POS).
 *
 * «Обновить» — обычная ссылка: оболочка Capacitor отдаёт чужой адрес системе, браузер
 * скачивает APK, Android спрашивает «Установить?». «Позже» прячет до следующей сборки.
 * В вебе и без номера сборки не появляется и сервер не спрашивает никогда.
 */
export function UpdateBanner(): ReactElement | null {
  const t = useT()
  const [installed] = useState(installedBuild)
  const [dismissed, setDismissed] = useState(getDismissedBuild)
  // Опрос — средствами TanStack Query: при запуске, при возврате в приложение
  // (не чаще раза в час — staleTime) и раз в три часа. Таймер в фоне не идёт.
  const { data: release } = useQuery({
    queryKey: ['app-release'],
    queryFn: fetchLatestRelease,
    enabled: installed !== null,
    staleTime: MIN_GAP_MS,
    refetchInterval: EVERY_MS,
    refetchOnWindowFocus: true,
  })

  if (installed === null || !release || !shouldOfferUpdate(installed, release.build, dismissed)) {
    return null
  }

  const later = (): void => {
    setDismissedBuild(release.build)
    setDismissed(release.build)
  }

  return (
    <div className="update-banner" role="status">
      <span className="update-banner__text">{t('update.ready')}</span>
      <a className="update-banner__action" href={release.apkUrl}>
        {t('update.action')}
      </a>
      <button className="update-banner__later" type="button" onClick={later}>
        {t('update.later')}
      </button>
    </div>
  )
}
