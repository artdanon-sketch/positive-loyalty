import { isNativeApp } from '../config/platform'
import { insideTelegram, telegramOpenChat, telegramOpenLink } from '../telegram/mini-app'

import { nativePlugin } from './capacitor-bridge'

/**
 * Открыть чужой сайт так, как принято на каждой площадке:
 *  • APK с модулем `@capacitor/browser` — окно внутри приложения (Custom Tabs: те же
 *    cookie и localStorage сайта, что в Chrome; «назад» возвращает в карту);
 *  • Telegram Mini App — `openLink` Telegram (на телефоне — его браузер поверх
 *    чата, на компьютере — браузер системы); старый клиент без него — тот же экран;
 *  • APK без модуля — тот же экран: старая оболочка отдаёт чужой адрес системному
 *    браузеру;
 *  • веб — новая вкладка, карта остаётся.
 *
 * Адрес может быть отложенным (`() => Promise<string>`, например с билетом от API).
 * Тогда новую вкладку открываем ДО запроса, синхронно в обработчике нажатия: окно,
 * открытое после `await`, браузер считает всплывающим и блокирует. Вкладке сразу
 * обрываем связь со страницей (`opener = null`), как делал `noopener`. Отложенный
 * адрес не пришёл — открывается `fallbackUrl`.
 *
 * Ответ `false` — браузер не дал новую вкладку: вызывающий может предложить нажать ещё раз.
 */

export type ExternalTarget = 'in-app' | 'telegram' | 'new-tab'

interface BrowserPlugin {
  open: (options: { url: string }) => Promise<void>
}

export function externalTarget(): ExternalTarget {
  if (isNativeApp()) {
    return 'in-app'
  }
  return insideTelegram() ? 'telegram' : 'new-tab'
}

/** Окно внутри приложения. `false` — модуля нет (старый APK) или он отказал. */
async function openInApp(url: string): Promise<boolean> {
  const browser = nativePlugin<BrowserPlugin>('Browser')
  if (browser === null) {
    return false
  }
  try {
    await browser.open({ url })
    return true
  } catch {
    return false
  }
}

export async function openExternal(
  fallbackUrl: string,
  resolveUrl: (() => Promise<string>) | null = null,
  target: ExternalTarget = externalTarget(),
): Promise<boolean> {
  const tab = target === 'new-tab' ? window.open('about:blank', '_blank') : null
  if (tab !== null) {
    tab.opener = null
  }

  const url = resolveUrl === null ? fallbackUrl : await resolveUrl().catch(() => fallbackUrl)

  if (target === 'in-app' && (await openInApp(url))) {
    return true
  }
  if (target === 'telegram' && telegramOpenLink(url)) {
    return true
  }
  if (tab !== null) {
    tab.location.replace(url)
    return true
  }
  if (target === 'new-tab') {
    // Вкладку не дали (запрет всплывающих окон) — хоть так.
    window.open(url, '_blank', 'noopener,noreferrer')
    return false
  }
  window.location.assign(url)
  return true
}

/**
 * Ссылка, которую попросил открыть сайт заведения из фрейма: чат Telegram внутри Telegram —
 * его же средствами, остальное — как любой чужой сайт.
 */
export async function openOutside(url: string): Promise<boolean> {
  if (new URL(url).hostname === 't.me' && telegramOpenChat(url)) {
    return true
  }
  return openExternal(url)
}
