import type { ReactElement } from 'react'
import { BrowserRouter } from 'react-router-dom'

import { readQueue } from '../pages/pos/offline-queue'
import { UpdateBanner } from '../shared/update/update-banner'
import { useReportReady } from '../shared/update/use-report-ready'
import { Providers } from './providers'
import { AppRoutes } from './routes'

const hasUnsent = (): boolean => readQueue().length > 0

export function App(): ReactElement {
  useReportReady()

  return (
    <Providers>
      <UpdateBanner hasUnsent={hasUnsent} />
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </Providers>
  )
}
