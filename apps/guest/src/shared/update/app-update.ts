import { AppReleaseResponse } from '@positive/contracts'

import { apiRequest } from '../api/api-client'
import { isNativeApp } from '../config/platform'

/**
 * Новая сборка приложения для Android: откуда узнаём и что запомнили.
 *
 * Номер сборки вшивает CI (`VITE_APP_BUILD` в android.yml) — тот же, что стал
 * `versionCode` APK. Последний опубликованный отдаёт наш API (`/v1/app-releases/guest`),
 * а он берёт его из GitHub Release — почему так, см. app-releases.service.ts в API.
 */

const BUILT: number = Number(import.meta.env.VITE_APP_BUILD ?? '')

/** Номер установленной сборки; null — веб или сборка без CI: им обновлений не предлагаем. */
export function installedBuild(): number | null {
  return isNativeApp() && Number.isInteger(BUILT) && BUILT > 0 ? BUILT : null
}

/** null — без сети, сборку не публиковали, сервер старый: плашка молчит, а не ругается. */
export async function fetchLatestRelease(): Promise<AppReleaseResponse | null> {
  try {
    return await apiRequest('/app-releases/guest', AppReleaseResponse)
  } catch {
    return null
  }
}

const DISMISSED_KEY = 'positive.guest.update.dismissed'

/** Сборка, на которой нажали «Позже». */
export function getDismissedBuild(): number | null {
  try {
    const stored = Number(window.localStorage.getItem(DISMISSED_KEY))
    return Number.isInteger(stored) && stored > 0 ? stored : null
  } catch {
    return null
  }
}

export function setDismissedBuild(build: number): void {
  try {
    window.localStorage.setItem(DISMISSED_KEY, String(build))
  } catch {
    // Нет localStorage — плашка вернётся при следующем запуске, это не беда.
  }
}
