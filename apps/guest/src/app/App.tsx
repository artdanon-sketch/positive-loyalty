import { useLayoutEffect } from 'react'

import { captureInvite } from '../shared/invite/pending-invite'
import { ErrorBoundary } from '../shared/errors/error-boundary'
import { UpdateBanner } from '../shared/update/update-banner'
import { useReportReady } from '../shared/update/use-report-ready'
import { AppProviders } from './providers/app-providers'
import { AppRoutes } from './routes'

export function App() {
  // Приглашение из адреса — раньше маршрутов. Переадресация на вход срезает адрес
  // в эффекте дочернего компонента, а эффекты раскладки родителя успевают первыми.
  useLayoutEffect(() => {
    captureInvite()
  }, [])

  return (
    <AppProviders>
      <UpdateBanner />
      <ErrorBoundary>
        <AppRoutes />
        <ReportReady />
      </ErrorBoundary>
    </AppProviders>
  )
}

/** Рядом с экранами, а не выше: упали они — упал и отчёт, и оболочка вернёт прежнюю сборку. */
function ReportReady(): null {
  useReportReady()

  return null
}
