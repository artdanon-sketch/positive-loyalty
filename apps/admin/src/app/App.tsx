import type { ReactElement } from 'react'
import { BrowserRouter } from 'react-router-dom'

import { UpdateBanner } from '../shared/update/update-banner'
import { Providers } from './providers'
import { AppRoutes } from './routes'

export function App(): ReactElement {
  return (
    <Providers>
      <UpdateBanner />
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </Providers>
  )
}
