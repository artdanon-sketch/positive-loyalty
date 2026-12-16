import { applyTheme, THEME_ATTRIBUTE, THEME_STORAGE_KEY } from '@positive/ui'

import { insideTelegram, telegramColorScheme, telegramPaint } from './mini-app'

const chosenByGuest = (): boolean => {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) !== null
  } catch {
    return false
  }
}

const paint = (): void => {
  telegramPaint(getComputedStyle(document.documentElement).getPropertyValue('--bg').trim())
}

/**
 * Вид внутри Telegram: тема — как в самом мессенджере, пока гость не выбрал свою в карте,
 * шапка — в цвет фона и перекрашивается вместе с темой.
 */
export function applyTelegramLook(): void {
  if (!insideTelegram()) {
    return
  }

  const scheme = telegramColorScheme()
  if (scheme !== null && !chosenByGuest()) {
    applyTheme(scheme, false)
  }

  paint()
  new MutationObserver(paint).observe(document.documentElement, {
    attributeFilter: [THEME_ATTRIBUTE],
  })
}
