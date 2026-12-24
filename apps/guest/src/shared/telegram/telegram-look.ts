import { THEME_ATTRIBUTE } from '@positive/ui'

import { insideTelegram, telegramPaint } from './mini-app'

const paint = (): void => {
  telegramPaint(getComputedStyle(document.documentElement).getPropertyValue('--bg').trim())
}

/**
 * Вид внутри Telegram: шапка — в цвет фона и перекрашивается вместе с темой. Саму тему
 * мессенджера не берём: без выбора гостя карта всегда светлая (владелец 25.12.2026).
 */
export function applyTelegramLook(): void {
  if (!insideTelegram()) {
    return
  }

  paint()
  new MutationObserver(paint).observe(document.documentElement, {
    attributeFilter: [THEME_ATTRIBUTE],
  })
}
