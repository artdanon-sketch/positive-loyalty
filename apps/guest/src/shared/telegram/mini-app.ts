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
 * ОБЪЕКТ `window.Telegram.WebApp` СОЗДАЁТ СКРИПТ TELEGRAM, а не клиент: клиент лишь
 * кладёт данные в адрес. До 16.12.2026 здесь было написано обратное, скрипт не
 * подключался, и внутри Telegram карта жила как в обычном браузере — без входа, темы и
 * «назад». Подключаем его только внутри Telegram (load-script.ts), поэтому наличие
 * объекта и есть признак «открыто в Telegram».
 */

interface TelegramWebApp {
  readonly initData?: string
  readonly initDataUnsafe?: { readonly start_param?: unknown }
  readonly BackButton?: TelegramBackButton
  ready?: () => void
  expand?: () => void
  openLink?: (url: string) => void
  openTelegramLink?: (url: string) => void
  isVersionAtLeast?: (version: string) => boolean
  readonly platform?: string
  readonly isFullscreen?: boolean
  setHeaderColor?: (color: string) => void
  setBackgroundColor?: (color: string) => void
  disableVerticalSwipes?: () => void
  showScanQrPopup?: (params: { text?: string }, onText: (text: string) => boolean) => void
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
 * Кто открыл карту — id из подписанных данных. Только чтобы узнать «тот же ли это человек»:
 * верить этому значению нельзя, подпись проверяет сервер.
 */
export function telegramUserId(): string | null {
  try {
    const user: unknown = JSON.parse(
      new URLSearchParams(telegramInitData() ?? '').get('user') ?? 'null',
    )
    const id = user !== null && typeof user === 'object' && 'id' in user ? user.id : null

    return typeof id === 'number' ? String(id) : null
  } catch {
    return null
  }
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
 * Жест «смахнуть вниз» отключаем: список заведений листают, а не закрывают им карту.
 */
export function telegramReady(): void {
  const app = webApp()

  app?.ready?.()
  app?.expand?.()
  if (app?.isVersionAtLeast?.('7.7') === true) {
    app.disableVerticalSwipes?.()
  }
}

/** Шапка и подложка Telegram — в цвет карты, а не серой полосой над ней. */
export function telegramPaint(color: string): void {
  const app = webApp()

  // Произвольный цвет шапки клиенты понимают с 6.9; раньше — только свои ключи темы.
  if (app?.isVersionAtLeast?.('6.9') === true && /^#[0-9a-f]{6}$/i.test(color)) {
    app.setHeaderColor?.(color)
    app.setBackgroundColor?.(color)
  }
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

/** Открыть ссылку `t.me/…` прямо в Telegram. `false` — не в Telegram или клиент старый. */
export function telegramOpenChat(url: string): boolean {
  const app = webApp()
  if (typeof app?.openTelegramLink !== 'function') {
    return false
  }
  try {
    app.openTelegramLink(url)
    return true
  } catch {
    return false
  }
}

/**
 * «Поделиться» внутри Telegram: выбор чата самим Telegram. Системного окна
 * (`navigator.share`) во вебвью Telegram на Android нет. `false` — не в Telegram.
 */
export function telegramShare(url: string, text: string): boolean {
  const app = webApp()
  if (typeof app?.openTelegramLink !== 'function') {
    return false
  }
  try {
    app.openTelegramLink(
      `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`,
    )
    return true
  } catch {
    return false
  }
}

/** Есть ли у Telegram свой сканер QR: телефоны с клиентом 6.4+. На компьютере его нет. */
export function telegramCanScan(): boolean {
  const app = webApp()

  return (
    typeof app?.showScanQrPopup === 'function' &&
    app.isVersionAtLeast?.('6.4') === true &&
    (app.platform === 'android' || app.platform === 'android_x' || app.platform === 'ios')
  )
}

/** Открыть сканер Telegram. Первый прочитанный код закрывает его. */
export function telegramScan(hint: string, onText: (text: string) => void): void {
  try {
    webApp()?.showScanQrPopup?.({ text: hint }, (text) => {
      onText(text)
      return true
    })
  } catch {
    // Сканер уже открыт — второго не нужно.
  }
}

/**
 * Над экраном есть шапка Telegram с рабочей кнопкой «назад» — своя полоска под ней лишняя.
 * Версию спрашиваем, а не наличие объекта: скрипт создаёт `BackButton` всегда, а клиент старше
 * 6.1 её не рисует. Во весь экран шапки нет, кнопки Telegram лежат поверх страницы.
 */
export function telegramHeadHasBack(): boolean {
  const app = webApp()

  return (
    app?.BackButton !== undefined &&
    app.isVersionAtLeast?.('6.1') === true &&
    app.isFullscreen !== true
  )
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
