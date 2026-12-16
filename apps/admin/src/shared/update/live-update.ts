import { ShellState, type WebReleaseResponse } from '@positive/contracts'

import { nativePlugin } from '../native/capacitor-bridge'

/**
 * Модуль оболочки, который меняет экраны без установки APK
 * (apps/mobile/shared/android/.../LiveUpdatePlugin.java — там же, почему так).
 * Близнец — `apps/guest/src/shared/update/live-update.ts`.
 */
interface LiveUpdatePlugin {
  state: () => Promise<unknown>
  update: (release: WebReleaseResponse) => Promise<void>
  ready: (options: { build: number }) => Promise<void>
}

const plugin = (): LiveUpdatePlugin | null => nativePlugin<LiveUpdatePlugin>('LiveUpdate')

/** null — веб или APK старше этой возможности. */
export async function shellState(): Promise<ShellState | null> {
  try {
    return ShellState.parse(await plugin()?.state())
  } catch {
    return null
  }
}

/** Скачать и открыть новые экраны. Удалось — страницу сразу заменит новая. */
export async function installWebRelease(release: WebReleaseResponse): Promise<void> {
  const live = plugin()

  if (live === null) {
    throw new Error('LiveUpdate недоступен')
  }
  await live.update(release)
}

/** Первый экран показан. Не скажем этого за 20 секунд — оболочка вернёт прежнюю сборку. */
export function reportReady(build: number): void {
  void plugin()
    ?.ready({ build })
    .catch(() => undefined)
}
