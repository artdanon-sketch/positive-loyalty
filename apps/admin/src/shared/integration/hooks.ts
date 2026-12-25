import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import type { IntegrationSummary } from '@positive/contracts'

import { useAuth } from '../auth/auth-context'

/** Ключ экрана интеграции. «Подключить кассу» сбрасывает его — и флаг ниже вместе с ним. */
export const INTEGRATION_KEY = ['admin', 'integration'] as const

/** Подключена ли касса POSitive и гасит ли она подарки сама. docs/02, раздел 5.16. */
export function useIntegrationSummary(): UseQueryResult<IntegrationSummary, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: [...INTEGRATION_KEY, 'summary'],
    queryFn: () => authFetch<IntegrationSummary>('/admin/integration/summary'),
    staleTime: 5 * 60 * 1000,
  })
}
