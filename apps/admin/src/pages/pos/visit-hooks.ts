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

const STORE = 'positive.pos.visit-card'

interface Stored {
  readonly tenantId: string
  readonly data: PosVisitCard
}

const readStored = (tenantId: string): PosVisitCard | undefined => {
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORE) ?? 'null') as Stored | null
    return stored?.tenantId === tenantId ? stored.data : undefined
  } catch {
    return undefined
  }
}

const writeStored = (tenantId: string, data: PosVisitCard): void => {
  try {
    window.localStorage.setItem(STORE, JSON.stringify({ tenantId, data } satisfies Stored))
  } catch {
    // Хранилище закрыто — в следующий раз просто спросим сервер.
  }
}

/**
 * Карточка посещений заведения. Отказ сервера — тоже ответ «карточки нет»: сервер постарше
 * адреса не знает, и касса с чеками работает как раньше.
 *
 * ОБРЫВ СВЯЗИ — НЕ «КАРТОЧКИ НЕТ». Иначе касса массажа, моргни Wi-Fi при открытии, спросила бы
 * сумму чека. Поэтому последний ответ помним на планшете, а запрос повторяем.
 */
export function useVisitCard(): PosVisitCard | undefined {
  const { authFetch, session } = useAuth()
  const tenantId = session?.subject.tenantId ?? ''

  return useQuery({
    queryKey: ['pos', 'visit-card', 'venue', tenantId],
    queryFn: async () => {
      const data = await authFetch<PosVisitCard>('/pos/visit-card')
      writeStored(tenantId, data)
      return data
    },
    initialData: () => readStored(tenantId),
    // Запомненное показываем сразу, но сервер спрашиваем всё равно.
    initialDataUpdatedAt: 0,
    staleTime: 5 * 60 * 1000,
    networkMode: 'always',
    retry: (count, error) => count < 3 && isNetworkFailure(error),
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
    // Карточка, запрошенная ДО нажатия, придёт со старым счётом: мастер отметил бы второй раз.
    onMutate: () => queryClient.cancelQueries({ queryKey: guestKey(membershipId) }),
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
    onSuccess: async (result) => {
      await queryClient.cancelQueries({ queryKey: guestKey(membershipId) })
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
