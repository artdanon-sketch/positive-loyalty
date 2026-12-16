import { useEffect } from 'react'

import { installedBuild } from './app-update'
import { reportReady } from './live-update'

/**
 * «Первый экран показан». Не скажем этого за 20 секунд — оболочка вернёт прежнюю сборку.
 *
 * ⚠ Зовётся рядом с экранами ВНУТРИ `ErrorBoundary` и больше ниоткуда: упал экран — эффект
 * не сработает, и сломанная сборка откатится. Убери вызов — откатываться будет КАЖДОЕ
 * обновление.
 */
export function useReportReady(): void {
  useEffect(() => {
    const build = installedBuild()

    if (build !== null) {
      reportReady(build)
    }
  }, [])
}
