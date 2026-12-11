import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import type { IntegrationSummary } from '@positive/contracts'

import { useAuth } from '../auth/auth-context'

/**
 * Подключена ли касса POSitive. docs/02, раздел 5.16.
 *
 * Ключ кэша — под ключом экрана интеграции: «Подключить кассу» сбрасывает
 * ['admin', 'integration'], и флаг перечитывается вместе с ним.
 */
export function useIntegrationSummary(): UseQueryResult<IntegrationSummary, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: ['admin', 'integration', 'summary'],
    queryFn: () => authFetch<IntegrationSummary>('/admin/integration/summary'),
    staleTime: 5 * 60 * 1000,
  })
}
