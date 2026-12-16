/**
 * Модули родной оболочки приложения (Capacitor) — через `window.Capacitor`, который
 * оболочка кладёт в вебвью сама: тащить `@capacitor/core` в веб-сборку ради пары
 * вызовов незачем (та же логика, что в `shared/config/platform.ts`).
 *
 * Модуля нет (браузер, старый APK) — `null`: кнопки, которая падает, не будет.
 */

interface CapacitorBridge {
  readonly isPluginAvailable?: (name: string) => boolean
  readonly Plugins?: Record<string, unknown>
}

export function nativePlugin<T>(name: string): T | null {
  try {
    const bridge = (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor
    if (bridge?.isPluginAvailable?.(name) !== true) {
      return null
    }
    return (bridge.Plugins?.[name] as T | undefined) ?? null
  } catch {
    return null
  }
}
