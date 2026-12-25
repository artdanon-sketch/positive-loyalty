import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import type {
  AdminDashboard,
  AdminLedgerList,
  AdminToday,
  DashboardPeriod,
} from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'

export const TODAY_KEY = ['admin', 'today'] as const
export const RECENT_KEY = ['admin', 'ledger', 'recent'] as const

export const PERIODS: readonly DashboardPeriod[] = ['7d', '30d', '90d']

/**
 * Сводка экрана «Обзор». `GET /v1/admin/dashboard` (docs/03, раздел 2).
 *
 * `keepPreviousData`: при переключении периода старые цифры остаются на месте,
 * пока едут новые. Иначе экран схлопывается в скелетоны на каждый клик, и
 * владелец теряет то, с чем сравнивал.
 */
export function useDashboard(period: DashboardPeriod): UseQueryResult<AdminDashboard, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: ['admin', 'dashboard', period],
    queryFn: () => authFetch<AdminDashboard>(`/admin/dashboard?period=${period}`),
    placeholderData: keepPreviousData,
  })
}

/**
 * «Сегодня» — `GET /v1/admin/today` (docs/02, раздел 5.1.2). Обновляется раз в минуту:
 * вкладка с главной часто висит открытой весь день, и выручка в ней не должна
 * застыть на утренней.
 */
export function useToday(): UseQueryResult<AdminToday, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: TODAY_KEY,
    queryFn: () => authFetch<AdminToday>('/admin/today'),
    refetchInterval: 60_000,
  })
}

const RECENT_ROWS = 7

/**
 * Верх журнала для «Прямо сейчас». Минуту перечитывается сам — на случай, если поток
 * начислений оборвался, — а при живом потоке сразу (Page.tsx).
 */
export function useRecentLedger(): UseQueryResult<AdminLedgerList, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: RECENT_KEY,
    queryFn: () =>
      authFetch<AdminLedgerList>(`/admin/ledger?limit=${String(RECENT_ROWS)}&offset=0&detail=1`),
    refetchInterval: 60_000,
  })
}
