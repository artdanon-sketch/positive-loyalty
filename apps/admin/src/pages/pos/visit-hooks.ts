import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import type {
  PosVisitCard,
  PosVisitGuest,
  VisitGiftRedeemResult,
  VisitMarkResult,
} from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'
import { newKey } from '../../shared/ids/new-key'
import { usePosConfig } from './hooks'
import {
  announceArrived,
  dropMark,
  isFlying,
  isUnsettled,
  refuseMark,
  sendMark,
  subscribeVisitQueue,
  visitQueue,
  waitingFor,
} from './visit-queue'
import type { VisitQueue, WaitingMark } from './visit-queue'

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

/** `undefined` вместе с `unknown` — ещё не знаем, отмечают здесь услуги или считают чек. */
export interface VenueVisitCard {
  readonly data: PosVisitCard | undefined
  readonly unknown: 'loading' | 'failed' | null
  readonly retry: () => void
}

/**
 * Карточка посещений заведения. Отказ сервера — тоже ответ «карточки нет»: сервер постарше
 * адреса не знает, и касса с чеками работает как раньше.
 *
 * ОБРЫВ СВЯЗИ — НЕ «КАРТОЧКИ НЕТ». Иначе касса массажа, моргни Wi-Fi при открытии, спросила бы
 * сумму чека. Поэтому последний ответ помним на планшете, запрос повторяем, а пока не знаем —
 * так и говорим. Но сбой карточки не должен закрыть чек кассе с баллами: её узнаём ещё и по
 * правилам кассы (`visitsOnly`).
 */
export function useVisitCard(): VenueVisitCard {
  const { authFetch, session } = useAuth()
  const tenantId = session?.subject.tenantId ?? ''

  const query = useQuery({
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
    refetchOnReconnect: true,
    retry: (count, error) => count < 3 && isUnsettled(error),
  })

  const config = usePosConfig().data
  const counted = config !== undefined && config.visitsOnly !== true

  return {
    data: query.data,
    unknown:
      query.data !== undefined || counted || (query.isError && !isUnsettled(query.error))
        ? null
        : query.isFetching
          ? 'loading'
          : 'failed',
    retry: () => void query.refetch(),
  }
}

export function useVisitGuest(membershipId: string): UseQueryResult<PosVisitGuest, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: guestKey(membershipId),
    queryFn: () => authFetch<PosVisitGuest>(`/pos/visit-card/guests/${membershipId}`),
    // Открыли гостя — счёт с сервера. Запомненный полминуты назад показал бы «5», когда
    // отмечено уже шесть, и мастер отметил бы ещё раз.
    staleTime: 0,
    gcTime: 0,
    networkMode: 'always',
    refetchOnReconnect: true,
  })
}

/** Дольше не ждём: мастер должен понять, что связи нет, а отметка дойдёт сама. */
const ANSWER_MS = 15_000

/** Как часто досылаем сами. */
const RESEND_MS = 15_000

const usePost = () => {
  const { authFetch } = useAuth()

  return useCallback(
    async <Result>(path: string, body: object, key?: string): Promise<Result> => {
      const stop = new AbortController()
      const timer = window.setTimeout(() => {
        stop.abort()
      }, ANSWER_MS)
      try {
        return await authFetch<Result>(path, {
          method: 'POST',
          body: JSON.stringify(body),
          signal: stop.signal,
          headers: {
            'Content-Type': 'application/json',
            ...(key === undefined ? {} : { 'Idempotency-Key': key }),
          },
        })
      } finally {
        window.clearTimeout(timer)
      }
    },
    [authFetch],
  )
}

const usePostMark = () => {
  const post = usePost()

  return useCallback(
    ({ key, membershipId, serviceId, optionKey }: WaitingMark) =>
      post<VisitMarkResult>('/pos/visit-card/marks', { membershipId, serviceId, optionKey }, key),
    [post],
  )
}

/** Каждый ответ приносит карточку целиком — второй запрос за ней не нужен. */
const useVisitAction = <Input, Result>(
  membershipId: string,
  send: (input: Input) => Promise<Result>,
  guestOf: (result: Result) => PosVisitGuest,
): UseMutationResult<Result, Error, Input> => {
  const queryClient = useQueryClient()

  return useMutation({
    // Без связи — сразу отказ, а не вечное «отмечаем…».
    networkMode: 'always',
    // Карточка, запрошенная ДО нажатия, придёт со старым счётом: мастер отметил бы второй раз.
    onMutate: () => queryClient.cancelQueries({ queryKey: guestKey(membershipId) }),
    mutationFn: send,
    // Отказал сервер — значит, карточку уже поменяли с другого планшета: показываем свежую.
    onError: (error) => {
      if (!isUnsettled(error)) {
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

export type MarkChoice = Pick<WaitingMark, 'serviceId' | 'optionKey' | 'item'>

/** Поставить отметку. Судьба прошлой неизвестна — досылается она, а новой нет. */
export const useVisitMark = (membershipId: string, guestName: string | null) => {
  const { session } = useAuth()
  const postMark = usePostMark()
  const here = useRef(true)

  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])

  return useVisitAction<MarkChoice, VisitMarkResult & { mark: WaitingMark }>(
    membershipId,
    async (choice) => {
      const { tenantId = '', staffId = '', displayName = '' } = session?.subject ?? {}
      const mark = waitingFor(visitQueue(), tenantId, membershipId) ?? {
        ...choice,
        key: newKey(),
        tenantId,
        staffId,
        staffName: displayName,
        membershipId,
        guestName,
        at: Date.now(),
      }
      try {
        const result = await sendMark(mark, postMark)
        if (!here.current) {
          announceArrived({ mark, gift: result.gift })
        }
        return { ...result, mark }
      } catch (error) {
        if (!isUnsettled(error)) {
          if (here.current) {
            dropMark(mark.key)
          } else {
            refuseMark(mark.key, (error as Error).message)
          }
        }
        throw error
      }
    },
    (result) => result.guest,
  )
}

export const useVisitQueue = (): VisitQueue => useSyncExternalStore(subscribeVisitQueue, visitQueue)

/** Дослать ждущую отметку; чем кончилось, скажет `MarkNews`. */
export function useSendWaiting(): (mark: WaitingMark) => Promise<void> {
  const queryClient = useQueryClient()
  const postMark = usePostMark()

  return useCallback(
    async (mark: WaitingMark): Promise<void> => {
      try {
        const { guest, gift } = await sendMark(mark, postMark)
        await queryClient.cancelQueries({ queryKey: guestKey(mark.membershipId) })
        queryClient.setQueryData(guestKey(mark.membershipId), guest)
        announceArrived({ mark, gift })
      } catch (error) {
        if (!isUnsettled(error)) {
          refuseMark(mark.key, (error as Error).message)
        }
      }
    },
    [postMark, queryClient],
  )
}

/**
 * Досылает отметки сама: связь вернулась, программу открыли снова, прошло четверть минуты.
 * Чужую — только по нажатию: имя отметившего сервер берёт из входа.
 */
export function useResendMarks(): void {
  const { session } = useAuth()
  const resend = useSendWaiting()
  const tenantId = session?.subject.tenantId
  const staffId = session?.subject.staffId

  useEffect(() => {
    let stopped = false
    const resendOwn = async (): Promise<void> => {
      for (const mark of visitQueue().waiting) {
        // Сменился мастер, пока ждали прошлый ответ: остальные ушли бы под его именем.
        if (stopped) {
          return
        }
        if (
          mark.tenantId === tenantId &&
          mark.staffId === staffId &&
          mark.refused === undefined &&
          !isFlying(mark.key)
        ) {
          await resend(mark)
        }
      }
    }
    const run = (): void => {
      void resendOwn()
    }
    run()
    window.addEventListener('online', run)
    const timer = window.setInterval(run, RESEND_MS)
    return () => {
      stopped = true
      window.removeEventListener('online', run)
      window.clearInterval(timer)
    }
  }, [resend, staffId, tenantId])
}

export const useVoidVisitMark = (membershipId: string) => {
  const post = usePost()
  return useVisitAction<string, PosVisitGuest>(
    membershipId,
    (id) => post(`/pos/visit-card/marks/${id}/void`, {}),
    (result) => result,
  )
}

export const useRedeemVisitGift = (membershipId: string) => {
  const post = usePost()
  return useVisitAction<{ id: string; key: string }, VisitGiftRedeemResult>(
    membershipId,
    ({ id, key }) => post(`/pos/visit-card/gifts/${id}/redeem`, {}, key),
    (result) => result.guest,
  )
}
