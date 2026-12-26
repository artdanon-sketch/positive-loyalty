import { useEffect, useRef } from 'react'

import { insideTelegram, showTelegramBack } from './mini-app'

/** Показать «назад» в шапке Telegram, пока компонент на экране. `null` — кнопка не наша. */
export function useTelegramBack(onBack: (() => void) | null): void {
  const latest = useRef(onBack)
  useEffect(() => {
    latest.current = onBack
  })

  const active = onBack !== null
  useEffect(
    () => (active && insideTelegram() ? showTelegramBack(() => latest.current?.()) : undefined),
    [active],
  )
}
