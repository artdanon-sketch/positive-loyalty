import { useSyncExternalStore } from 'react'

/**
 * Планшет или телефон: на широком экране касса в два столбца и со своей
 * клавиатурой, на узком — в один и с системной.
 *
 * Решает ширина, а не вид устройства: одна и та же программа открыта и на планшете
 * у стойки, и на телефоне владельца, и в окне на ноутбуке.
 */
const query = (): MediaQueryList => window.matchMedia('(min-width: 900px)')

const subscribe = (onChange: () => void): (() => void) => {
  const media = query()
  media.addEventListener('change', onChange)
  return () => {
    media.removeEventListener('change', onChange)
  }
}

export const useWide = (): boolean => useSyncExternalStore(subscribe, () => query().matches)
