import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import type {
  AdminVisitCard,
  VisitActivity,
  VisitCardSettings,
  VisitService,
  VisitServiceInput,
} from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'
import { newKey } from '../../shared/ids/new-key'

/** Карточка посещений в бэк-офисе. docs/02, раздел 3.13. */

const KEY = ['admin', 'visit-card'] as const
const STALE_MS = 5 * 60 * 1000

export function useAdminVisitCard(enabled = true): UseQueryResult<AdminVisitCard, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: [...KEY, 'card'],
    queryFn: () => authFetch<AdminVisitCard>('/admin/visit-card'),
    staleTime: STALE_MS,
    retry: false,
    enabled,
  })
}

/** Пользуется ли заведение карточкой: от этого зависит вкладка в «Акциях». */
export const useVisitCardOn = (enabled: boolean): boolean =>
  useAdminVisitCard(enabled).data?.card != null

/**
 * Есть ли в заведении баллы. Пока ответа нет или сервер не ответил — «есть»: так у всех,
 * кроме заведений с одной карточкой посещений.
 */
export const usePointsOn = (enabled = true): boolean =>
  useAdminVisitCard(enabled).data?.card?.withPoints !== false

export function useVisitActivity(): UseQueryResult<VisitActivity, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: [...KEY, 'activity'],
    queryFn: () => authFetch<VisitActivity>('/admin/visit-card/activity'),
  })
}

const useSend = <Input, Result>(
  request: (input: Input) => { path: string; method: 'POST' | 'PUT'; body: object },
): UseMutationResult<Result, Error, Input> => {
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input) => {
      const { path, method, body } = request(input)
      return authFetch<Result>(path, {
        method,
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
      })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: KEY })
      void queryClient.invalidateQueries({ queryKey: ['pos', 'visit-card'] })
    },
  })
}

export const useSaveVisitCard = () =>
  useSend<VisitCardSettings, AdminVisitCard>((body) => ({
    path: '/admin/visit-card',
    method: 'PUT',
    body,
  }))

export const useSaveVisitService = () =>
  useSend<{ id: string | null; input: VisitServiceInput }, VisitService>(({ id, input }) => ({
    path: id === null ? '/admin/visit-card/services' : `/admin/visit-card/services/${id}`,
    method: id === null ? 'POST' : 'PUT',
    body: input,
  }))

export const useVoidMark = () =>
  useSend<string, unknown>((id) => ({
    path: `/pos/visit-card/marks/${id}/void`,
    method: 'POST',
    body: {},
  }))

/** Ключ нового варианта: из минут, а без них — случайный. По нему складываются отметки. */
export const optionKey = (minutes: number | null, taken: readonly string[]): string => {
  const own = String(minutes)
  return minutes !== null && !taken.includes(own) ? own : `o-${newKey().slice(0, 8)}`
}
