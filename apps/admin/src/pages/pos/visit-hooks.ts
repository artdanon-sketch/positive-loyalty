import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import type {
  PosVisitCard,
  PosVisitGuest,
  VisitGiftRedeemResult,
  VisitMarkInput,
  VisitMarkResult,
} from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'
import { isNetworkFailure } from './offline-queue'

const guestKey = (membershipId: string) => ['pos', 'visit-card', 'guest', membershipId] as const

/**
 * Карточка посещений заведения. Ошибка — тоже ответ «карточки нет»: сервер постарше адреса не
 * знает, и касса с чеками работает как раньше.
 */
export function useVisitCard(): PosVisitCard | undefined {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: ['pos', 'visit-card'],
    queryFn: () => authFetch<PosVisitCard>('/pos/visit-card'),
    staleTime: 5 * 60 * 1000,
    retry: false,
  }).data
}

export function useVisitGuest(membershipId: string): UseQueryResult<PosVisitGuest, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: guestKey(membershipId),
    queryFn: () => authFetch<PosVisitGuest>(`/pos/visit-card/guests/${membershipId}`),
  })
}

/** Каждый ответ приносит карточку целиком — второй запрос за ней не нужен. */
const useVisitAction = <Input, Result>(
  membershipId: string,
  send: (input: Input) => { path: string; key?: string; body?: object },
  guestOf: (result: Result) => PosVisitGuest,
): UseMutationResult<Result, Error, Input> => {
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    // Без связи — сразу отказ, а не вечное «отмечаем…»: мастер нажмёт ещё раз с тем же ключом.
    networkMode: 'always',
    mutationFn: (input) => {
      const { path, key, body } = send(input)
      return authFetch<Result>(path, {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
        headers: {
          'Content-Type': 'application/json',
          ...(key === undefined ? {} : { 'Idempotency-Key': key }),
        },
      })
    },
    // Отказал сервер — значит, карточку уже поменяли с другого планшета: показываем свежую.
    onError: (error) => {
      if (!isNetworkFailure(error)) {
        void queryClient.invalidateQueries({ queryKey: guestKey(membershipId) })
      }
    },
    onSuccess: (result) => {
      queryClient.setQueryData(guestKey(membershipId), guestOf(result))
      void queryClient.invalidateQueries({ queryKey: ['admin'] })
    },
  })
}

export const useVisitMark = (membershipId: string) =>
  useVisitAction<Omit<VisitMarkInput, 'membershipId'> & { key: string }, VisitMarkResult>(
    membershipId,
    ({ key, ...choice }) => ({
      path: '/pos/visit-card/marks',
      key,
      body: { membershipId, ...choice },
    }),
    (result) => result.guest,
  )

export const useVoidVisitMark = (membershipId: string) =>
  useVisitAction<string, PosVisitGuest>(
    membershipId,
    (id) => ({ path: `/pos/visit-card/marks/${id}/void` }),
    (result) => result,
  )

export const useRedeemVisitGift = (membershipId: string) =>
  useVisitAction<{ id: string; key: string }, VisitGiftRedeemResult>(
    membershipId,
    ({ id, key }) => ({ path: `/pos/visit-card/gifts/${id}/redeem`, key }),
    (result) => result.guest,
  )
