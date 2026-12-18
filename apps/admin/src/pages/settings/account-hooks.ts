import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import type { AccountState, ChangePasswordInput } from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'

/** Свой аккаунт: почта и задан ли пароль. docs/02, раздел 1.6. */
const ACCOUNT_KEY = ['account'] as const

export function useAccount(): UseQueryResult<AccountState, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: ACCOUNT_KEY,
    queryFn: () => authFetch<AccountState>('/account'),
  })
}

export function useChangePassword(): UseMutationResult<AccountState, Error, ChangePasswordInput> {
  const { authFetch } = useAuth()
  const client = useQueryClient()

  return useMutation({
    mutationFn: (input) =>
      authFetch<AccountState>('/account/password', {
        method: 'PUT',
        body: JSON.stringify(input),
        headers: { 'Content-Type': 'application/json' },
      }),
    onSuccess: (state) => {
      client.setQueryData(ACCOUNT_KEY, state)
    },
  })
}
