import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

import { applyLocale, DEFAULT_LOCALE } from '../shared/i18n'

// jsdom не реализует matchMedia, а на нём стоит выбор темы по системной настройке.
// Без заглушки падает не тема, а весь рендер.
if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string): MediaQueryList => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
}

// jsdom называет себя английским, а экраны в тестах проверяются по исходным, русским текстам.
Object.defineProperty(window.navigator, 'languages', { configurable: true, get: () => ['ru-RU'] })

beforeEach(() => {
  window.localStorage.clear()
  applyLocale(DEFAULT_LOCALE)
  document.documentElement.removeAttribute('data-theme')
  window.history.pushState({}, '', '/')
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
