import {
  AppReleaseResponse,
  findAppUpdate,
  WebReleaseResponse,
  type AndroidApp,
  type AppUpdate,
} from '@positive/contracts'

import { requestJson } from '../api/http'
import { isNativeApp } from '../config/platform'
import { PRODUCT } from '../config/product'

import { shellState } from './live-update'

/**
 * Новая сборка приложений «Владелец» и «Касса» для Android: откуда узнаём и что запомнили.
 *
 * Тот же механизм, что у карты гостя (`apps/guest/src/shared/update`): номер сборки вшивает
 * CI (`VITE_APP_BUILD` в android.yml), последний опубликованный отдаёт наш API
 * (`/v1/app-releases/:app`), а он берёт его из GitHub Release.
 */

const BUILT: number = Number(import.meta.env.VITE_APP_BUILD ?? '')

/** Какое из двух приложений собрано из этого исходника. */
const APP: AndroidApp = PRODUCT === 'CASHIER' ? 'cashier' : 'owner'

/** Номер установленной сборки; null — веб или сборка без CI: им обновлений не предлагаем. */
export function installedBuild(): number | null {
  return isNativeApp() && Number.isInteger(BUILT) && BUILT > 0 ? BUILT : null
}

/** null — без сети, сборку не публиковали, сервер старый: плашка молчит, а не ругается. */
const quietly = async <T>(
  path: string,
  schema: { parse: (data: unknown) => T },
): Promise<T | null> => {
  try {
    return schema.parse(await requestJson<unknown>(path))
  } catch {
    return null
  }
}

/** Чем обновиться; null — нечем. В старом APK модуля обновления нет — там остаётся APK. */
export async function findUpdate(installed: number): Promise<AppUpdate | null> {
  return findAppUpdate({
    installed,
    shell: await shellState(),
    fetchWeb: () => quietly(`/app-releases/${APP}/web`, WebReleaseResponse),
    fetchApk: () => quietly(`/app-releases/${APP}`, AppReleaseResponse),
  })
}

/** Свой ключ у каждого приложения: на одном телефоне могут стоять оба. */
const DISMISSED_KEY = `positive.${APP}.update.dismissed`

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
