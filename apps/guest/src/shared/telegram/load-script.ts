/**
 * Скрипт Telegram — только когда карту открыл Telegram. docs/02, раздел 1.3.1.
 *
 * Без него нет `window.Telegram.WebApp`, а значит, ни входа без нажатий, ни «назад», ни
 * темы. В браузере и в приложении скрипт не грузим: там он лишний запрос к чужому
 * серверу до первого экрана и сломал бы признак «открыто в Telegram» (mini-app.ts).
 *
 * ЗВАТЬ ДО ПЕРВОЙ ОТРИСОВКИ: маршруты срезают данные Telegram из адреса, а вход без
 * нажатий решается первым кадром.
 */
const SCRIPT_URL = 'https://telegram.org/js/telegram-web-app.js'
/** Ждём недолго: без скрипта карта работает, просто как в браузере. */
const TIMEOUT_MS = 4_000
/** Сюда скрипт складывает данные запуска: после перезагрузки в адресе их уже нет. */
const STORED_KEY = '__telegram__initParams'

const openedByTelegram = (): boolean => {
  if (/[#&?]tgWebApp(?:Data|Version|Platform)=/.test(window.location.hash)) {
    return true
  }
  try {
    return window.sessionStorage.getItem(STORED_KEY) !== null
  } catch {
    return false
  }
}

/**
 * Скрипт не загрузился (telegram.org закрыт у провайдера) — вход всё равно возможен:
 * подписанные данные лежат в адресе, и серверу нужны только они.
 */
const fallback = (hash: string): void => {
  const target = window as unknown as { Telegram?: unknown }
  const initData = new URLSearchParams(hash.replace(/^#/, '')).get('tgWebAppData')

  if (target.Telegram === undefined && initData !== null) {
    const startParam = new URLSearchParams(initData).get('start_param')
    target.Telegram = { WebApp: { initData, initDataUnsafe: { start_param: startParam } } }
  }
}

export async function loadTelegram(): Promise<void> {
  if (!openedByTelegram()) {
    return
  }

  const { hash } = window.location

  await new Promise<void>((resolve) => {
    const script = document.createElement('script')
    const timer = window.setTimeout(resolve, TIMEOUT_MS)
    const done = (): void => {
      window.clearTimeout(timer)
      resolve()
    }
    script.src = SCRIPT_URL
    script.addEventListener('load', done)
    script.addEventListener('error', done)
    document.head.appendChild(script)
  })

  fallback(hash)
}
