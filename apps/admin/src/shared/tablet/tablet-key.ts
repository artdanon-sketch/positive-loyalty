/**
 * Ключ планшета программы кассира на самом планшете. docs/02, раздел 1.4.4.
 *
 * Сам по себе ничего не открывает: показывает имена, а дальше нужен PIN. Поэтому
 * живёт в localStorage и переживает выход кассира — подключён планшет, а не человек.
 */
const KEY = 'positive.till.tablet'

export const readTabletKey = (): string | null => {
  try {
    return window.localStorage.getItem(KEY)
  } catch {
    return null
  }
}

/** false — запомнить негде (приватное окно): планшет забыл бы себя при закрытии. */
export const writeTabletKey = (value: string | null): boolean => {
  try {
    if (value === null) {
      window.localStorage.removeItem(KEY)
    } else {
      window.localStorage.setItem(KEY, value)
    }
    return true
  } catch {
    return false
  }
}

/** Код из QR (`…/tablet#code=ABCD2345`) или то, что набрали руками, как есть. */
export const tabletCodeFrom = (value: string): string => {
  const hash = value.indexOf('#')
  return hash === -1 ? value : (new URLSearchParams(value.slice(hash + 1)).get('code') ?? '')
}
