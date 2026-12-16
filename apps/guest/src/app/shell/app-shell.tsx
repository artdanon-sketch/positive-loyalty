import type { ReactElement } from 'react'
import { Outlet } from 'react-router-dom'

import { useNativePushSession } from '../../shared/push/use-native-push'
import { BottomNav } from './bottom-nav'

/**
 * Каркас вошедшего гостя: экран и нижнее меню. Сканер живёт вне каркаса —
 * камера во весь экран, меню под пальцем только мешает навести код.
 */
export function AppShell(): ReactElement {
  useNativePushSession()

  return (
    <div className="shell">
      <div className="shell__screen">
        <Outlet />
      </div>
      <BottomNav />
    </div>
  )
}
