import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import { GuestSurvey, GuestSurveys, GuestSurveySettings } from '@positive/contracts'
import type { SurveyAnswerInput } from '@positive/contracts'

import { useLocale } from '../../../shared/i18n/i18n-context'
import { useSession } from '../../../shared/session/session-context'
import { WALLET_QUERY_KEY } from '../hooks'

/** Опросы гостя. docs/02, раздел 5.22. */

const KEY = ['guest', 'surveys'] as const
const LIST_KEY = [...KEY, 'list'] as const
const SETTINGS_KEY = [...KEY, 'settings'] as const

const pathOf = (id: string, action: string, locale: string): string =>
  `/guest/surveys/${encodeURIComponent(id)}${action}?locale=${locale}`

/** Сервер опросов не знает или не ответил — карточки нет, карта работает и без неё. */
export function useSurveys(): UseQueryResult<GuestSurveys, Error> {
  const { authGet, session } = useSession()
  const locale = useLocale()

  return useQuery({
    queryKey: [...LIST_KEY, locale],
    queryFn: () => authGet(`/guest/surveys?locale=${locale}`, GuestSurveys),
    enabled: session !== null,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  })
}

/** Открытый опрос. С карточки показываем сразу, но переспрашиваем: ответить могли в Telegram. */
export function useSurvey(id: string, first: GuestSurvey | null): UseQueryResult<GuestSurvey> {
  const { authGet } = useSession()
  const locale = useLocale()

  return useQuery({
    queryKey: [...KEY, 'one', id, locale],
    queryFn: () => authGet(pathOf(id, '', locale), GuestSurvey),
    ...(first === null ? {} : { initialData: first }),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
    retry: 1,
  })
}

export function useAnswerSurvey(
  id: string,
): UseMutationResult<GuestSurvey, Error, SurveyAnswerInput> {
  const { authPost } = useSession()
  const queryClient = useQueryClient()
  const locale = useLocale()
  const key = [...KEY, 'one', id, locale]

  return useMutation({
    mutationFn: async (input) => {
      // Чтение, начатое до ответа, не должно вернуть на экран прошлый вопрос.
      await queryClient.cancelQueries({ queryKey: key })
      return authPost(pathOf(id, '/answer', locale), input, GuestSurvey)
    },
    onSuccess: (survey) => {
      queryClient.setQueryData(key, survey)
      void queryClient.invalidateQueries({ queryKey: LIST_KEY })
      if (survey.giftState === 'GIVEN') {
        void queryClient.invalidateQueries({ queryKey: WALLET_QUERY_KEY })
      }
    },
  })
}

/** «Не хочу отвечать»; `mute` — и больше не присылать. */
export function useDeclineSurvey(id: string): UseMutationResult<void, Error, { mute: boolean }> {
  const { authPost, authPut } = useSession()
  const queryClient = useQueryClient()
  const locale = useLocale()

  return useMutation({
    mutationFn: async ({ mute }) => {
      if (mute) {
        await authPut('/guest/surveys/settings', { surveys: false }, GuestSurveySettings)
      }
      await authPost(pathOf(id, '/decline', locale), {}, GuestSurvey)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  })
}

export function useSurveySettings(): UseQueryResult<GuestSurveySettings, Error> {
  const { authGet } = useSession()

  return useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: () => authGet('/guest/surveys/settings', GuestSurveySettings),
    retry: false,
  })
}

export function useSaveSurveySettings(): UseMutationResult<GuestSurveySettings, Error, boolean> {
  const { authPut } = useSession()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (surveys) => authPut('/guest/surveys/settings', { surveys }, GuestSurveySettings),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  })
}
