import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import type {
  AdminDashboard,
  AdminToday,
  DashboardPeriod,
  Overview,
  OverviewPeriod,
} from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'

export const OVERVIEW_KEY = ['admin', 'overview'] as const

export const OVERVIEW_PERIODS: readonly OverviewPeriod[] = ['today', '7d', '30d']

/** Периоды остальных экранов: отчёты, отзывы, безопасность. */
export const PERIODS: readonly DashboardPeriod[] = ['7d', '30d', '90d']

/**
 * Первый экран одного заведения — `GET /v1/admin/overview` (docs/02, раздел 5.1.4).
 *
 * Минуту перечитывается сам — вкладка с главной висит открытой весь день, — а при живом
 * потоке начислений сразу (Page.tsx). `keepPreviousData`: при смене периода старые цифры
 * стоят на месте, пока едут новые, и владелец не теряет то, с чем сравнивал.
 */
export function useVenueOverview(period: OverviewPeriod): UseQueryResult<Overview, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: [...OVERVIEW_KEY, 'venue', period],
    queryFn: () => authFetch<Overview>(`/admin/overview?period=${period}`),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  })
}

/** Все заведения владельца вместе. Потока на сеть нет — перечитывается каждые полминуты. */
export function useNetworkOverview(period: OverviewPeriod): UseQueryResult<Overview, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: [...OVERVIEW_KEY, 'network', period],
    queryFn: () => authFetch<Overview>(`/admin/network/overview?period=${period}`),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  })
}

/** Советы, часы и сравнение с прошлым периодом. `GET /v1/admin/dashboard` (docs/03, раздел 2). */
export function useDashboard(period: DashboardPeriod): UseQueryResult<AdminDashboard, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: ['admin', 'dashboard', period],
    queryFn: () => authFetch<AdminDashboard>(`/admin/dashboard?period=${period}`),
    placeholderData: keepPreviousData,
  })
}

/** Что в настройке ещё не сделано — `GET /v1/admin/today` (docs/02, раздел 5.1.2). */
export function useSetup(enabled: boolean): UseQueryResult<AdminToday, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: ['admin', 'today'],
    queryFn: () => authFetch<AdminToday>('/admin/today'),
    enabled,
  })
}
