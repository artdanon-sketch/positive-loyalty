import {
  SiteLinkConfirmed,
  SiteLinkPeek,
  SiteLinkStatus,
  encodeSiteLinkStart,
} from '@positive/contracts'
import {
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import { z } from 'zod'

import { apiRequest } from '../../shared/api/api-client'
import { useSession } from '../../shared/session/session-context'

/** Пакет и схема — как в AndroidManifest.xml приложения гостя (см. pages/signin/open-ways.ts). */
const APP_PACKAGE = 'app.positive.loyalty.guest'
const APP_SCHEME = 'positive-loyalty'

/** Заявка по коду — без входа: заведения, знак, срок. */
export function useSiteLinkPeek(code: string | null): UseQueryResult<SiteLinkPeek> {
  return useQuery({
    queryKey: ['site-link', code],
    queryFn: () => apiRequest(`/guest/site-link/${encodeURIComponent(code ?? '')}`, SiteLinkPeek),
    enabled: code !== null,
    retry: false,
    staleTime: 0,
    networkMode: 'always',
  })
}

export function useConfirmSiteLink(): UseMutationResult<SiteLinkConfirmed, Error, string> {
  const { authPost } = useSession()
  return useMutation({
    mutationFn: (code: string) => authPost('/guest/site-link/confirm', { code }, SiteLinkConfirmed),
  })
}

export function useDeclineSiteLink(): UseMutationResult<{ status: SiteLinkStatus }, Error, string> {
  const { authPost } = useSession()
  return useMutation({
    mutationFn: (code: string) =>
      authPost('/guest/site-link/decline', { code }, z.object({ status: SiteLinkStatus }).strict()),
  })
}

/** Мини-приложение бота сразу с заявкой: `t.me/<бот>?startapp=l_<код>`. */
export const telegramSiteLinkUrl = (bot: string, code: string): string =>
  `https://t.me/${bot}?startapp=${encodeSiteLinkStart(code)}`

/**
 * Программа на Android с заявкой. Нет программы — Chrome идёт по запасному адресу: обратно на эту же
 * страницу с `?choose=1`, где остаются Telegram и браузер (а не скачивание APK посреди заказа).
 */
export const androidSiteLinkUrl = (code: string, back: string): string =>
  `intent://open?link=${code}#Intent;scheme=${APP_SCHEME};package=${APP_PACKAGE};` +
  `S.browser_fallback_url=${encodeURIComponent(back)};end`
