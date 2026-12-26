import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { applyTheme } from '@positive/ui'

import '@positive/ui/tokens.css'
import '@positive/ui/tokens-admin.css'
import './styles.css'
import './styles/shell.css'
import './styles/overview.css'
import './styles/guests.css'
import './styles/dialogs.css'
import './styles/network.css'
import './styles/surveys.css'

import { App } from './app/App'
import { adminInitialTheme } from './app/initial-theme'
import { getInitialLocale } from './shared/i18n'

// Тема ставится до первого рендера: иначе первый кадр приезжает в чужой теме
// и моргает. Второй аргумент `false` — не запоминать: иначе вид по умолчанию
// запишется в localStorage как осознанный выбор человека.
// Тот же приём для языка — чтобы `lang` был честным с самого начала.
applyTheme(adminInitialTheme(), false)
document.documentElement.setAttribute('lang', getInitialLocale())

const container = document.getElementById('root')

if (container === null) {
  throw new Error('Не найден элемент #root — проверьте index.html')
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
