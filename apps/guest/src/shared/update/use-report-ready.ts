import { useEffect } from 'react'

import { installedBuild } from './app-update'
import { reportReady } from './live-update'

/**
 * «Первый экран показан». Не скажем этого за 20 секунд — оболочка вернёт прежнюю сборку.
 *
 * ⚠ Зовётся из App и больше ниоткуда: эффект корня сработает, только если собралось всё
 * дерево. Убери вызов — и КАЖДОЕ обновление будет откатываться.
 */
export function useReportReady(): void {
  useEffect(() => {
    const build = installedBuild()

    if (build !== null) {
      reportReady(build)
    }
  }, [])
}
