import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  InfiniteData,
  UseInfiniteQueryResult,
  UseMutationResult,
  UseQueryResult,
} from '@tanstack/react-query'
import type {
  AdminSurvey,
  AdminSurveysList,
  CreateSurveyInput,
  SurveyAnswersPage,
  SurveyFormOptions,
  SurveyPreview,
  SurveyPreviewInput,
  SurveyResults,
  SurveyTestLink,
} from '@positive/contracts'

import { ApiError } from '../../shared/api/http'
import { useAuth } from '../../shared/auth/auth-context'

/** Опросы гостей. docs/02, раздел 5.22. */

const KEY = ['admin', 'surveys'] as const

const send = (body: object, method = 'POST'): RequestInit => ({
  method,
  body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json' },
})

const isGoing = (survey: AdminSurvey | undefined): boolean =>
  survey?.status === 'RUNNING' || survey?.status === 'SCHEDULED'

/** Раздел закрыт на сервере — или опроса с таким адресом нет. */
export const isClosed = (error: Error | null): boolean =>
  error instanceof ApiError && error.status === 404

const retry = (failures: number, error: Error): boolean => failures < 1 && !isClosed(error)

/** Пока раздел закрыт на сервере, он отвечает 404 — и вкладки нет. */
export function useSurveys(): UseQueryResult<AdminSurveysList, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: [...KEY, 'list'],
    queryFn: () => authFetch<AdminSurveysList>('/admin/surveys'),
    retry,
    refetchInterval: ({ state }) => (state.data?.items.some(isGoing) === true ? 30_000 : false),
  })
}

export function useSurvey(id: string | undefined): UseQueryResult<AdminSurvey, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: [...KEY, 'one', id],
    queryFn: () => authFetch<AdminSurvey>(`/admin/surveys/${encodeURIComponent(id ?? '')}`),
    enabled: id !== undefined,
    retry,
    // Форма черновика заполняется один раз: из старого ответа она собралась бы старой.
    gcTime: 0,
    refetchInterval: ({ state }) => (isGoing(state.data) ? 30_000 : false),
  })
}

export function useSurveyOptions(): UseQueryResult<SurveyFormOptions, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: [...KEY, 'options'],
    queryFn: () => authFetch<SurveyFormOptions>('/admin/surveys/options'),
    retry,
  })
}

export function useSurveyPreview(input: SurveyPreviewInput): UseQueryResult<SurveyPreview, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: [...KEY, 'preview', input],
    queryFn: () => authFetch<SurveyPreview>('/admin/surveys/preview', send(input)),
    enabled: input.venueIds.length > 0,
  })
}

export function useSurveyResults(
  survey: Pick<AdminSurvey, 'id' | 'status'>,
): UseQueryResult<SurveyResults, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: [...KEY, 'results', survey.id],
    queryFn: () => authFetch<SurveyResults>(`/admin/surveys/${survey.id}/results`),
    refetchInterval: survey.status === 'RUNNING' ? 30_000 : false,
  })
}

export interface AnswerChoice {
  readonly question?: number
  readonly value?: number
  readonly own?: true
}

export function useSurveyAnswers(
  id: string,
  { question, value, own }: AnswerChoice,
): UseInfiniteQueryResult<InfiniteData<SurveyAnswersPage>, Error> {
  const { authFetch } = useAuth()
  const query = new URLSearchParams()
  if (question !== undefined) query.set('question', String(question))
  if (value !== undefined) query.set('value', String(value))
  if (own === true) query.set('own', '1')

  return useInfiniteQuery({
    queryKey: [...KEY, 'answers', id, query.toString()],
    queryFn: ({ pageParam }) =>
      authFetch<SurveyAnswersPage>(
        `/admin/surveys/${id}/answers?${query.toString()}&offset=${String(pageParam)}`,
      ),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const shown = pages.reduce((sum, page) => sum + page.items.length, 0)
      return last.items.length === 0 || shown >= last.total ? undefined : shown
    },
  })
}

/** Сохранённый черновик, к которому относится правка. null — ещё не сохраняли. */
export interface SavedSurvey {
  readonly id: string
  readonly version: number
}

export function useSaveSurvey(): UseMutationResult<
  AdminSurvey,
  Error,
  { readonly input: CreateSurveyInput; readonly saved: SavedSurvey | null }
> {
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ input, saved }) =>
      saved === null
        ? authFetch<AdminSurvey>('/admin/surveys', send(input))
        : authFetch<AdminSurvey>(
            `/admin/surveys/${saved.id}`,
            send({ ...input, version: saved.version }, 'PUT'),
          ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [...KEY, 'list'] })
    },
  })
}

export type SurveyAction =
  | { readonly kind: 'copy' | 'stop'; readonly id: string }
  | { readonly kind: 'launch'; readonly id: string; readonly version: number }
  | { readonly kind: 'extend'; readonly id: string; readonly endsAt: string }

export function useSurveyAction(): UseMutationResult<AdminSurvey, Error, SurveyAction> {
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ kind, id, ...body }) =>
      authFetch<AdminSurvey>(`/admin/surveys/${id}/${kind}`, send(body)),
    onSuccess: (survey) => {
      // Черновик в кэш не кладём: он прожил бы там пять минут, мимо `gcTime: 0`,
      // и форма открылась бы без последних правок.
      if (survey.status !== 'DRAFT') {
        queryClient.setQueryData([...KEY, 'one', survey.id], survey)
      }
      void queryClient.invalidateQueries({ queryKey: [...KEY, 'list'] })
    },
  })
}

/** Ссылка на бота, который пришлёт опрос открывшему — «Отправить себе на пробу». */
export function useSurveyTest(): UseMutationResult<SurveyTestLink, Error, string> {
  const { authFetch } = useAuth()

  return useMutation({
    mutationFn: (id) => authFetch<SurveyTestLink>(`/admin/surveys/${id}/test`, send({})),
  })
}
