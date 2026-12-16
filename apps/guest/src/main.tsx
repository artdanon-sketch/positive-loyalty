import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import '@positive/ui/tokens.css'
import './styles/global.css'
import './styles/screens.css'
import { App } from './app/App'
import { registerServiceWorker } from './shared/install/service-worker'
import { loadTelegram } from './shared/telegram/load-script'
import { applyTelegramLook } from './shared/telegram/telegram-look'

const rootElement = document.getElementById('root')

if (rootElement === null) {
  throw new Error('В index.html не найден элемент #root')
}

// Регистрация до первой отрисовки не нужна: поток заступает после загрузки.
registerServiceWorker()

// Вне Telegram обещание выполняется сразу: первый экран никого не ждёт.
void loadTelegram().then(() => {
  applyTelegramLook()
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})
