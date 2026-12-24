import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import type {
  DisablePointsNetworkResult,
  PointsNetworkReport,
  PointsNetworkState,
} from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'

/** «Единая сеть» баллов. docs/02, раздел 5.21. */
const STATE_KEY = ['admin', 'points-network'] as const

export function usePointsNetwork(): UseQueryResult<PointsNetworkState, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: STATE_KEY,
    queryFn: () => authFetch<PointsNetworkState>('/admin/points-network'),
  })
}

export function usePointsNetworkReport(
  from: string,
  to: string,
  enabled: boolean,
): UseQueryResult<PointsNetworkReport, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: [...STATE_KEY, 'report', from, to],
    queryFn: () =>
      authFetch<PointsNetworkReport>(
        `/admin/points-network/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      ),
    enabled,
  })
}

export function useEnablePointsNetwork(): UseMutationResult<PointsNetworkState, Error, string[]> {
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (tenantIds) =>
      authFetch<PointsNetworkState>('/admin/points-network/enable', {
        method: 'POST',
        body: JSON.stringify({ tenantIds }),
        headers: { 'Content-Type': 'application/json' },
      }),
    onSuccess: async (state) => {
      queryClient.setQueryData(STATE_KEY, state)
      // Правила баллов пришли из этого заведения во все — и гостям показываем сумму.
      await queryClient.invalidateQueries()
    },
  })
}

export function useDisablePointsNetwork(): UseMutationResult<
  DisablePointsNetworkResult,
  Error,
  void
> {
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () =>
      authFetch<DisablePointsNetworkResult>('/admin/points-network/disable', { method: 'POST' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
    },
  })
}
