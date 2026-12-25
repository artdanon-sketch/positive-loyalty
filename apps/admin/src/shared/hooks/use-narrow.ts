import { useSyncExternalStore } from 'react'

/**
 * Телефон: нижнее меню вместо бокового, карточка гостя — отдельным экраном.
 *
 * Разметку выбирает код, а не CSS: два меню разом дали бы диктору и клавиатуре
 * каждый раздел дважды. Граница та же, что у программы кассира (pages/pos/use-wide.ts).
 */
const query = (): MediaQueryList => window.matchMedia('(max-width: 899.98px)')

const subscribe = (onChange: () => void): (() => void) => {
  const media = query()
  media.addEventListener('change', onChange)
  return () => {
    media.removeEventListener('change', onChange)
  }
}

export const useNarrow = (): boolean => useSyncExternalStore(subscribe, () => query().matches)
