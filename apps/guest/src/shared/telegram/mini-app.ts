/**
 * Карта гостя, открытая внутри Telegram. docs/02, раздел 1.4.
 *
 * ЧТО ЭТО. Telegram умеет открывать обычную страницу в окне поверх чата
 * и класть в неё подписанные данные о том, кто её открыл. Для нас это значит
 * две вещи: вход без единого нажатия и канал связи с гостем — бот, через
 * который потом уходят рассылки.
 *
 * ПОЧЕМУ ОТДЕЛЬНЫЙ МОДУЛЬ, А НЕ ОБРАЩЕНИЯ К window ПО ВСЕМУ ПРИЛОЖЕНИЮ.
 * Всё, что приходит из окружения Telegram, — чужое и непроверенное: версия
 * клиента может быть старой, полей может не быть, окна может не быть вовсе.
 * Один модуль с честными типами избавляет остальной код от `any` и от вопроса
 * «а вдруг здесь undefined».
 *
 * СКРИПТ TELEGRAM МЫ НЕ ПОДКЛЮЧАЕМ. Объект `window.Telegram.WebApp` вставляет
 * сам клиент Telegram при открытии; снаружи его не будет — и это ровно тот
 * признак, по которому мы отличаем «открыто в Telegram» от «открыто в браузере».
 */

interface TelegramWebApp {
  readonly initData?: string
  readonly initDataUnsafe?: { readonly start_param?: unknown }
  readonly colorScheme?: string
  readonly BackButton?: TelegramBackButton
  ready?: () => void
  expand?: () => void
  openLink?: (url: string) => void
}

interface TelegramBackButton {
  show?: () => void
  hide?: () => void
  onClick?: (callback: () => void) => void
  offClick?: (callback: () => void) => void
}

interface TelegramWindow {
  readonly Telegram?: { readonly WebApp?: TelegramWebApp }
}

const webApp = (): TelegramWebApp | null => {
  if (typeof window === 'undefined') {
    return null
  }

  return (window as unknown as TelegramWindow).Telegram?.WebApp ?? null
}

/**
 * Подписанные данные для входа. null — открыто не в Telegram либо клиент
 * ничего не подписал (так бывает у мини-приложения, открытого из канала).
 */
export function telegramInitData(): string | null {
  const data = webApp()?.initData

  return typeof data === 'string' && data.length > 0 ? data : null
}

/**
 * Параметр ссылки `t.me/<бот>?startapp=<параметр>`, с которой открыли карту.
 *
 * Клиент кладёт его в два места: в `initDataUnsafe.start_param` и в адрес страницы
 * как `tgWebAppStartParam`. Старые клиенты заполняют только адрес, поэтому читаем оба.
 * Значение непроверенное — разбирает его `decodeTelegramStart`.
 */
export function telegramStartParam(location: Location = window.location): string | null {
  const fromApp = webApp()?.initDataUnsafe?.start_param
  if (typeof fromApp === 'string' && fromApp.length > 0) {
    return fromApp
  }

  const fromUrl = new URLSearchParams(location.search).get('tgWebAppStartParam')

  return fromUrl !== null && fromUrl.length > 0 ? fromUrl : null
}

/** Открыто ли приложение внутри Telegram — хоть со входом, хоть без. */
export function insideTelegram(): boolean {
  return webApp() !== null
}

/**
 * Сказать Telegram, что страница готова, и развернуть окно на всю высоту.
 *
 * Без `ready()` клиент держит заставку поверх страницы; без `expand()` окно
 * открывается на половину экрана, и карта с QR-кодом оказывается за сгибом.
 * Обе команды необязательные: на старом клиенте их может не быть.
 */
export function telegramReady(): void {
  const app = webApp()

  app?.ready?.()
  app?.expand?.()
}

/** Тема мессенджера: гостю привычнее видеть карту в том же виде, что и чат. */
export function telegramColorScheme(): 'dark' | 'light' | null {
  const scheme = webApp()?.colorScheme

  return scheme === 'dark' || scheme === 'light' ? scheme : null
}

/**
 * Открыть чужой сайт средствами Telegram: на телефоне — его встроенный браузер
 * поверх чата, на компьютере и в вебе — браузер системы. Переход «в том же окне»
 * там не годится: мини-приложение на компьютере живёт во фрейме, и сайт, запретивший
 * показ во фрейме, открылся бы пустым. `false` — клиент старый, метода нет.
 */
export function telegramOpenLink(url: string): boolean {
  const app = webApp()
  if (typeof app?.openLink !== 'function') {
    return false
  }
  try {
    app.openLink(url)
    return true
  } catch {
    return false
  }
}

/**
 * Кнопка «назад» в шапке Telegram. Пока её нет, системное «назад» Android в
 * мини-приложении закрывает карту целиком; показанная — приходит к нам нажатием.
 * Возвращает «убрать»: снять обработчик и спрятать кнопку. Старый клиент без
 * BackButton — ничего не делаем.
 */
export function showTelegramBack(onBack: () => void): () => void {
  const button = webApp()?.BackButton
  if (button === undefined) {
    return () => undefined
  }

  button.onClick?.(onBack)
  button.show?.()

  return () => {
    button.offClick?.(onBack)
    button.hide?.()
  }
}
