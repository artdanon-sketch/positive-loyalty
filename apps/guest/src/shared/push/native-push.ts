import { PushDeviceConfig, PushSubscribed } from '@positive/contracts'

import { isNativeApp } from '../config/platform'
import { nativePlugin } from '../native/capacitor-bridge'
import type { SessionContextValue } from '../session/session-context'

/**
 * Уведомления в APK — через Firebase (модуль `@capacitor/push-notifications`).
 * docs/02, раздел 2.10. Web Push в WebView Android не работает.
 *
 * ⚠ БЕЗ FIREBASE В СБОРКЕ МОДУЛЬ ТРОГАТЬ НЕЛЬЗЯ: `register()` роняет приложение целиком
 * («Default FirebaseApp is not initialized»). Поэтому сборка ставит `VITE_PUSH_NATIVE=1`
 * только вместе с `google-services.json` — см. .github/workflows/android.yml.
 */

const BUILT_WITH_FIREBASE = import.meta.env.VITE_PUSH_NATIVE === '1'

/** Токен, отданный серверу с этого телефона. Есть — значит гость уведомления включил. */
const TOKEN_KEY = 'positive.push.device'
const REGISTER_TIMEOUT_MS = 15_000

type Receive = 'prompt' | 'prompt-with-rationale' | 'granted' | 'denied'

interface PushPlugin {
  checkPermissions: () => Promise<{ receive: Receive }>
  requestPermissions: () => Promise<{ receive: Receive }>
  register: () => Promise<void>
  addListener: (event: string, callback: (data: unknown) => void) => unknown
}

type AuthPost = SessionContextValue['authPost']
type AuthGet = SessionContextValue['authGet']

export const pushPlugin = (): PushPlugin | null =>
  BUILT_WITH_FIREBASE && isNativeApp() ? nativePlugin<PushPlugin>('PushNotifications') : null

export function savedDeviceToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function saveDeviceToken(token: string | null): void {
  try {
    if (token === null) {
      localStorage.removeItem(TOKEN_KEY)
    } else {
      localStorage.setItem(TOKEN_KEY, token)
    }
  } catch {
    // Хранилище закрыто — уведомления включатся заново при следующем нажатии.
  }
}

/** Сервер умеет слать в APK? Старый API (404) и ошибка — «нет». */
export const serverSendsToDevices = (authGet: AuthGet): Promise<boolean> =>
  authGet('/guest/push/device', PushDeviceConfig).then(
    (config) => config.enabled,
    () => false,
  )

/** Слушать событие модуля; возвращает «перестать». Старый мост отдаёт не обещание, а объект. */
export function listen(
  plugin: PushPlugin,
  event: string,
  callback: (data: unknown) => void,
): () => void {
  const handle = Promise.resolve(plugin.addListener(event, callback))
  return () => {
    void handle.then((added) => (added as { remove?: () => unknown } | undefined)?.remove?.())
  }
}

/** Взять у Firebase токен и отдать серверу. Разрешение к этому моменту уже дано. */
export async function bindNativeDevice(plugin: PushPlugin, authPost: AuthPost): Promise<void> {
  const cleanup: Array<() => void> = []
  try {
    const token = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Firebase не ответил'))
      }, REGISTER_TIMEOUT_MS)
      cleanup.push(
        () => {
          clearTimeout(timer)
        },
        listen(plugin, 'registration', (data) => {
          resolve((data as { value: string }).value)
        }),
        listen(plugin, 'registrationError', () => {
          reject(new Error('Телефон не получил токен уведомлений'))
        }),
      )
      plugin.register().catch(reject)
    })
    await authPost('/guest/push/device', { token }, PushSubscribed)
    saveDeviceToken(token)
  } finally {
    cleanup.forEach((stop) => {
      stop()
    })
  }
}

/**
 * Отвязать телефон: гость вышел или выключил уведомления. Сети нет — не держим:
 * при входе следующего гостя сервер перепишет телефон на него.
 */
export async function releaseNativeDevice(authPost: AuthPost): Promise<void> {
  const token = savedDeviceToken()
  if (token === null) {
    return
  }
  saveDeviceToken(null)
  await Promise.race([
    authPost('/guest/push/device/remove', { token }, PushSubscribed).catch(() => null),
    new Promise((resolve) => setTimeout(resolve, 2_000)),
  ])
}

/** Куда ведёт уведомление. Только путь внутри приложения: чужой адрес не открываем. */
export function pushTarget(data: unknown): string | null {
  const url = (data as { notification?: { data?: { url?: unknown } } } | null)?.notification?.data
    ?.url
  return typeof url === 'string' && /^\/(?!\/)/.test(url) ? url : null
}
