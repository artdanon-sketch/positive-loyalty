import { useEffect } from 'react'

let taken: (() => void) | null = null

/** Нажали «назад» в шапке Telegram: своё действие экрана, если он его просил, иначе общее. */
export function pressTelegramBack(common: () => void): void {
  ;(taken ?? common)()
}

/**
 * Пока экран открыт, «назад» Telegram делает `onBack`. Саму кнопку держит `TelegramBack`: вместо
 * экрана гость может увидеть «связь потерялась», и без кнопки «назад» закрыло бы карту целиком.
 */
export function useTelegramBack(onBack: () => void): void {
  useEffect(() => {
    taken = onBack
    return () => {
      taken = null
    }
  }, [onBack])
}
