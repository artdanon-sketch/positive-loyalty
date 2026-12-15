/**
 * Окно сайта внутри приложения «Карта гостя» — модуль `@capacitor/browser`.
 *
 * На Android это Custom Tabs: страница открывается поверх карты, с теми же
 * cookie и localStorage сайта, что в Chrome (корзина, сохранённые адреса), а
 * «назад» возвращает в карту. Обращаемся через `window.Capacitor`, как вход
 * Google (`google-sign-in.ts`): `@capacitor/browser` живёт в нативной сборке
 * (`apps/mobile/guest`), в веб-сборку его тащить незачем.
 *
 * В старом APK модуля нет — тогда `false`, и вызывающий открывает адрес как
 * раньше: оболочка отдаёт чужой адрес системному браузеру.
 */

interface CapacitorBridge {
  readonly isPluginAvailable?: (name: string) => boolean
  readonly Plugins?: Record<string, unknown>
}

interface BrowserPlugin {
  open: (options: { url: string }) => Promise<void>
}

const PLUGIN = 'Browser'

const browserPlugin = (): BrowserPlugin | null => {
  try {
    const bridge = (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor
    if (bridge?.isPluginAvailable?.(PLUGIN) !== true) {
      return null
    }
    return (bridge.Plugins?.[PLUGIN] as BrowserPlugin | undefined) ?? null
  } catch {
    return null
  }
}

export function isInAppBrowserAvailable(): boolean {
  return browserPlugin() !== null
}

/** Открыть адрес внутри приложения. `false` — модуля нет или он отказал. */
export async function openInAppBrowser(url: string): Promise<boolean> {
  const plugin = browserPlugin()
  if (plugin === null) {
    return false
  }
  try {
    await plugin.open({ url })
    return true
  } catch {
    return false
  }
}
