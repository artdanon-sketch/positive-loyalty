import type { ReactElement } from 'react'
import { BrowserRouter } from 'react-router-dom'

import { UpdateBanner } from '../shared/update/update-banner'
import { useReportReady } from '../shared/update/use-report-ready'
import { Providers } from './providers'
import { AppRoutes } from './routes'

export function App(): ReactElement {
  useReportReady()

  return (
    <Providers>
      <UpdateBanner />
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </Providers>
  )
}
