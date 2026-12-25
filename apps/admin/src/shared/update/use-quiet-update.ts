import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import type { AppUpdate } from '@positive/contracts'

import { installWebRelease } from './live-update'
import { canUpdateQuietly, screenState, takeTry } from './quiet'

const CHECK_MS = 2_000

/** `effectiveType` знает только Android; не знаем — считаем связь хорошей. */
const isSlowNetwork = (): boolean => {
  const { connection } = navigator as Navigator & { connection?: { effectiveType?: string } }
  return connection?.effectiveType !== undefined && connection.effectiveType !== '4g'
}

/**
 * Поставить новые экраны самим, когда программой не пользуются (quiet.ts — когда именно).
 *
 * `true` — ставим прямо сейчас: экран на эти секунды закрывают заставкой. Оболочка
 * откроет сборку, как только скачает, и чек, начатый за это время, пропал бы.
 */
export function useQuietUpdate(
  update: AppUpdate | null | undefined,
  hasUnsent: () => boolean,
): boolean {
  const queryClient = useQueryClient()
  const [startedAt] = useState(() => Date.now())
  const [isInstalling, setIsInstalling] = useState(false)
  const touchedAt = useRef<number | null>(null)
  /** Не вышло — в этом запуске больше не пробуем: есть плашка с кнопкой. */
  const failedBuild = useRef<number | null>(null)

  useEffect(() => {
    const touch = (): void => {
      touchedAt.current = Date.now()
    }
    window.addEventListener('pointerdown', touch, true)
    window.addEventListener('keydown', touch, true)

    return () => {
      window.removeEventListener('pointerdown', touch, true)
      window.removeEventListener('keydown', touch, true)
    }
  }, [])

  useEffect(() => {
    // APK сам не поставить: Android спрашивает человека.
    if (update?.kind !== 'web' || isInstalling) {
      return
    }

    const { build, release } = update
    const timer = window.setInterval(() => {
      const isGoodMoment = canUpdateQuietly({
        ...screenState(),
        isBusyData: queryClient.isMutating() + queryClient.isFetching() > 0 || hasUnsent(),
        startedAt,
        touchedAt: touchedAt.current,
        now: Date.now(),
      })

      if (!isGoodMoment || failedBuild.current === build || isSlowNetwork() || !takeTry(build)) {
        return
      }

      setIsInstalling(true)
      installWebRelease(release).catch(() => {
        failedBuild.current = build
        setIsInstalling(false)
      })
    }, CHECK_MS)

    return () => {
      window.clearInterval(timer)
    }
  }, [hasUnsent, isInstalling, queryClient, startedAt, update])

  return isInstalling
}
