import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { applyTheme, getCurrentTheme, type Theme } from '@positive/ui'

import { ThemeContext, type ThemeValue } from '../../shared/theme/theme-context'

interface ThemeProviderProps {
  children: ReactNode
}

export function ThemeProvider({ children }: ThemeProviderProps) {
  // Уже применённая: её до отрисовки ставит index.html.
  const [theme, setTheme] = useState<Theme>(getCurrentTheme)

  // Синхронизация DOM с состоянием — без записи в хранилище: тема по умолчанию не должна
  // превратиться в выбор гостя. Запоминает только toggleTheme.
  useEffect(() => {
    applyTheme(theme, false)
    // Полоса браузера — в тон выбранной теме.
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#0a0e14' : '#fbf7f2')
  }, [theme])

  const toggleTheme = useCallback(() => {
    setTheme(applyTheme(theme === 'dark' ? 'light' : 'dark'))
  }, [theme])

  const value = useMemo<ThemeValue>(() => ({ theme, toggleTheme }), [theme, toggleTheme])

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}
