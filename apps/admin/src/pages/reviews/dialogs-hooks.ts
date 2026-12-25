import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import type {
  InfiniteData,
  UseInfiniteQueryResult,
  UseMutationResult,
  UseQueryResult,
} from '@tanstack/react-query'
import { ADMIN_DIALOGS_PAGE, AdminDialogsList, AdminDialogThread } from '@positive/contracts'
import type { AdminDialogsFilter, AdminDialogsUnread } from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'

/**
 * Переписка с гостями. docs/02, раздел 5.15.1.
 *
 * Ответ гостя приходит сам, поэтому экран переспрашивает сервер: открытую переписку чаще,
 * список и счётчик в меню — реже. На скрытой вкладке запросы не идут.
 */

const DIALOGS_KEY = ['admin', 'dialogs'] as const
const threadKey = (guestId: string): readonly unknown[] => [...DIALOGS_KEY, 'thread', guestId]

const THREAD_MS = 10_000
const LIST_MS = 20_000
const UNREAD_MS = 30_000

export function useDialogs(
  filter: AdminDialogsFilter | null,
  offset: number,
): UseQueryResult<AdminDialogsList, Error> {
  const { authFetch } = useAuth()
  const query = new URLSearchParams({
    ...(filter === null ? {} : { filter }),
    ...(offset === 0 ? {} : { offset: String(offset) }),
    limit: String(ADMIN_DIALOGS_PAGE),
  })

  return useQuery({
    queryKey: [...DIALOGS_KEY, 'list', query.toString()],
    queryFn: async () =>
      AdminDialogsList.parse(await authFetch<unknown>(`/admin/dialogs?${query.toString()}`)),
    placeholderData: keepPreviousData,
    refetchInterval: LIST_MS,
  })
}

/**
 * Сколько переписок с непрочитанным. Не ответил сервер — счётчика нет, меню работает.
 * Кассиру переписка закрыта: спрашивать незачем (`enabled`).
 */
export function useDialogsUnread(enabled = true): number {
  const { authFetch } = useAuth()
  const { data } = useQuery({
    queryKey: [...DIALOGS_KEY, 'unread'],
    queryFn: () => authFetch<Partial<AdminDialogsUnread>>('/admin/dialogs/unread'),
    refetchInterval: UNREAD_MS,
    retry: false,
    enabled,
  })

  return data?.unread ?? 0
}

/** Переписка страницами: первая — свежие сообщения, следующие — всё старше. */
export function useDialogThread(
  guestId: string,
): UseInfiniteQueryResult<InfiniteData<AdminDialogThread, string | null>, Error> {
  const { authFetch } = useAuth()

  return useInfiniteQuery({
    queryKey: threadKey(guestId),
    queryFn: async ({ pageParam }) =>
      AdminDialogThread.parse(
        await authFetch<unknown>(
          `/admin/dialogs/${encodeURIComponent(guestId)}${
            pageParam === null ? '' : `?before=${encodeURIComponent(pageParam)}`
          }`,
        ),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => (page.hasMore ? (page.messages[0]?.id ?? null) : null),
    refetchInterval: THREAD_MS,
  })
}

/**
 * Отправка. Ключ приходит от формы: один ключ на один текст, повтор не задваивает.
 * Переписка перечитывается и после отказа: причина уже видна в строке «куда уйдёт».
 */
export function useSendDialogMessage(
  guestId: string,
): UseMutationResult<unknown, Error, { key: string; text: string }> {
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ key, text }) =>
      authFetch<unknown>(`/admin/dialogs/${encodeURIComponent(guestId)}/messages`, {
        method: 'POST',
        body: JSON.stringify({ text }),
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: DIALOGS_KEY }),
  })
}

export function useReadDialog(guestId: string): UseMutationResult<unknown, Error, string> {
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (upTo) =>
      authFetch<unknown>(`/admin/dialogs/${encodeURIComponent(guestId)}/read`, {
        method: 'POST',
        body: JSON.stringify({ upTo }),
        headers: { 'Content-Type': 'application/json' },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [...DIALOGS_KEY, 'unread'] })
      void queryClient.invalidateQueries({ queryKey: [...DIALOGS_KEY, 'list'] })
    },
  })
}
