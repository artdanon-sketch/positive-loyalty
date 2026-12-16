import { useEffect } from 'react'

import { nativePlugin } from './capacitor-bridge'

/** apps/mobile/shared/android/…/ScreenPlugin.java. В APK старше этой возможности его нет. */
interface ScreenPlugin {
  bright: (options: { on: boolean }) => Promise<void>
}

/**
 * Пока лист кода открыт: экран не гаснет, а в приложении ещё и светит на полную — сканер
 * ловит тусклый экран через раз. Браузеру и Telegram яркость недоступна.
 */
export function useBrightScreen(): void {
  useEffect(() => {
    const screen = nativePlugin<ScreenPlugin>('Screen')
    void screen?.bright({ on: true }).catch(() => undefined)

    // Нет wakeLock (iOS до 16.4) или отказ (экономия заряда) — просто как раньше.
    const lock =
      'wakeLock' in navigator
        ? navigator.wakeLock.request('screen').catch(() => null)
        : Promise.resolve(null)

    return () => {
      void screen?.bright({ on: false }).catch(() => undefined)
      void lock.then((held) => held?.release())
    }
  }, [])
}
