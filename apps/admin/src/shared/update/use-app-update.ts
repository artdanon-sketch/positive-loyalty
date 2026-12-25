import type { AppUpdate } from '@positive/contracts'
import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'

import { findUpdate, installedBuild } from './app-update'

/** Чаще незачем: сборки выходят раз в дни, а сервер и так держит ответ 10 минут. */
const EVERY_MS = 3 * 60 * 60_000

/** Возврат в приложение спрашивает не чаще раза в час: переключаются туда-сюда постоянно. */
const MIN_GAP_MS = 60 * 60_000

/**
 * Есть ли новая сборка. Опрос — средствами TanStack Query: при запуске, при возврате
 * в приложение и раз в три часа. Таймер в фоне не идёт.
 */
export function useAppUpdate(): UseQueryResult<AppUpdate | null, Error> {
  const installed = installedBuild()

  return useQuery({
    queryKey: ['app-release'],
    queryFn: () => (installed === null ? null : findUpdate(installed)),
    enabled: installed !== null,
    staleTime: MIN_GAP_MS,
    refetchInterval: EVERY_MS,
    refetchOnWindowFocus: true,
  })
}
