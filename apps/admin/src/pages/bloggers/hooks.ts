import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import type { AdminPartnerList, PartnerPayoutInput, PartnerPayoutResult } from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'

/** Блогеры-партнёры заведения: цифры и «Выплачено». docs/02, раздел 5.6.11. */

const KEY = ['admin', 'bloggers'] as const

export function useBloggers(): UseQueryResult<AdminPartnerList, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: KEY,
    queryFn: () => authFetch<AdminPartnerList>('/admin/partners'),
  })
}

export function useBloggerPayout(): UseMutationResult<
  PartnerPayoutResult,
  Error,
  { partnerId: string; key: string; input: PartnerPayoutInput }
> {
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ partnerId, key, input }) =>
      authFetch<PartnerPayoutResult>(`/admin/partners/${encodeURIComponent(partnerId)}/payouts`, {
        method: 'POST',
        body: JSON.stringify(input),
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: KEY })
    },
  })
}
