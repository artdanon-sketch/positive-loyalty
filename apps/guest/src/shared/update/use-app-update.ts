import { useQuery } from '@tanstack/react-query'
import { useCallback, useState } from 'react'

import type { AppUpdate } from '@positive/contracts'

import { findUpdate, installedBuild } from './app-update'
import { installWebRelease } from './live-update'

/** Чаще незачем: сборки выходят раз в дни, а сервер и так держит ответ 10 минут. */
const EVERY_MS = 3 * 60 * 60_000
/** Возврат в приложение спрашивает не чаще раза в час: переключаются туда-сюда постоянно. */
const MIN_GAP_MS = 60 * 60_000

export interface AppUpdateState {
  /** null — веб или сборка без номера: обновлять нечего. */
  readonly installed: number | null
  readonly update: AppUpdate | null
  /** Ещё спрашиваем, есть ли новая. */
  readonly asking: boolean
  readonly progress: 'idle' | 'loading' | 'failed'
  /** Поставить новые экраны; новую оболочку ставит сам гость по ссылке `apkUrl`. */
  readonly install: () => void
}

/** Новая сборка приложения — один запрос на плашку и на экран ошибки. */
export function useAppUpdate(): AppUpdateState {
  const [installed] = useState(installedBuild)
  const [progress, setProgress] = useState<'idle' | 'loading' | 'failed'>('idle')

  // Опрос — средствами TanStack Query: при запуске, при возврате в приложение
  // (не чаще раза в час — staleTime) и раз в три часа. Таймер в фоне не идёт.
  const { data, isPending } = useQuery({
    queryKey: ['app-release'],
    queryFn: () => (installed === null ? null : findUpdate(installed)),
    enabled: installed !== null,
    staleTime: MIN_GAP_MS,
    refetchInterval: EVERY_MS,
    refetchOnWindowFocus: true,
  })
  const update = data ?? null

  const install = useCallback((): void => {
    if (update?.kind !== 'web') {
      return
    }
    setProgress('loading')
    installWebRelease(update.release).catch(() => {
      setProgress('failed')
    })
  }, [update])

  return { installed, update, asking: installed !== null && isPending, progress, install }
}
