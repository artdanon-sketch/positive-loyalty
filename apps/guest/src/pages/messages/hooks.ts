import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  InfiniteData,
  UseInfiniteQueryResult,
  UseMutationResult,
  UseQueryResult,
} from '@tanstack/react-query'
import { DialogDone, GuestDialogs, GuestDialogThread } from '@positive/contracts'
import type { SendGuestDialogMessageInput } from '@positive/contracts'

import { useSession } from '../../shared/session/session-context'

/**
 * Переписки с заведениями. docs/02, раздел 2.10.1.
 *
 * Ответ приходит сам: открытая переписка переспрашивает часто, счётчик на карте — раз
 * в минуту. Свёрнутое приложение не спрашивает.
 */

export const DIALOGS_QUERY_KEY = ['guest', 'dialogs'] as const

const THREAD_MS = 10_000
const LIST_MS = 60_000

const pathOf = (tenantId: string, tail = ''): string =>
  `/guest/dialogs/${encodeURIComponent(tenantId)}${tail}`

export function useGuestDialogs(): UseQueryResult<GuestDialogs, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: [...DIALOGS_QUERY_KEY, 'list'],
    queryFn: () => authGet('/guest/dialogs', GuestDialogs),
    enabled: session !== null,
    refetchInterval: LIST_MS,
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  })
}

/** Непрочитанные сообщения заведений — для колокольчика и профиля. */
export function useUnreadMessages(): number {
  return (useGuestDialogs().data?.items ?? []).reduce((sum, item) => sum + item.unread, 0)
}

export function useDialog(
  tenantId: string,
): UseInfiniteQueryResult<InfiniteData<GuestDialogThread, string | null>, Error> {
  const { authGet, session } = useSession()

  return useInfiniteQuery({
    queryKey: [...DIALOGS_QUERY_KEY, tenantId],
    queryFn: ({ pageParam }) =>
      authGet(
        pathOf(tenantId, pageParam === null ? '' : `?before=${encodeURIComponent(pageParam)}`),
        GuestDialogThread,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => (page.hasMore ? (page.messages[0]?.id ?? null) : null),
    enabled: session !== null,
    refetchInterval: THREAD_MS,
    refetchOnWindowFocus: true,
  })
}

/** Отправить. Ключ — от формы: повтор после обрыва связи не заводит второе сообщение. */
export function useSendMessage(
  tenantId: string,
): UseMutationResult<GuestDialogThread, Error, SendGuestDialogMessageInput> {
  const { authPost } = useSession()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input) => authPost(pathOf(tenantId, '/messages'), input, GuestDialogThread),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: DIALOGS_QUERY_KEY }),
  })
}

export function useReadMessages(tenantId: string): UseMutationResult<DialogDone, Error, string> {
  const { authPost } = useSession()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (upTo) => authPost(pathOf(tenantId, '/read'), { upTo }, DialogDone),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [...DIALOGS_QUERY_KEY, 'list'] })
    },
  })
}

export function useStopDialog(tenantId: string): UseMutationResult<DialogDone, Error, boolean> {
  const { authPost } = useSession()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (stopped) => authPost(pathOf(tenantId, '/stop'), { stopped }, DialogDone),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: DIALOGS_QUERY_KEY }),
  })
}
