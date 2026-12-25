import { useQuery } from '@tanstack/react-query'
import type { AdminReviewsList } from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'
import { NO_MESSAGE_FILTERS } from './messages-filters'
import { useMessages } from './messages-hooks'

/**
 * Сколько гостей ждут ответа — число на пункте «Общение» и строка в «Сделать сегодня».
 *
 * Своих правил здесь нет: обе цифры считает сервер, экраны «Отзывы» и «Жалобы»
 * показывают их же. Ключи начинаются так же, как у тех списков, поэтому после
 * ответа число уменьшается само.
 */
export interface Unanswered {
  readonly reviews: number
  readonly messages: number
}

const EVERY_FIVE_MINUTES = 5 * 60_000

export function useUnanswered(): Unanswered {
  const { authFetch } = useAuth()

  const reviews = useQuery({
    queryKey: ['admin', 'reviews', 'unanswered'],
    queryFn: () => authFetch<AdminReviewsList>('/admin/reviews?period=90d&limit=1&offset=0'),
    refetchInterval: EVERY_FIVE_MINUTES,
  })
  const messages = useMessages(NO_MESSAGE_FILTERS, 0)

  // Не загрузилось — нуль: метка в меню молчит, а не сообщает об ошибке на каждом экране.
  return {
    reviews: reviews.data?.summary?.unanswered ?? 0,
    messages: messages.data?.unanswered ?? 0,
  }
}
