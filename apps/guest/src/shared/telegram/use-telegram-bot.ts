import { TelegramBotName } from '@positive/contracts'
import { useQuery } from '@tanstack/react-query'

import { apiRequest } from '../api/api-client'

/** null — бота нет, Telegram не ответил или сервер старый: ссылку в Telegram не показываем. */
export const fetchTelegramBot = async (): Promise<string | null> => {
  try {
    return (await apiRequest('/auth/social/telegram/bot', TelegramBotName)).botUsername
  } catch {
    return null
  }
}

/** Имя бота для ссылок и QR; undefined — ещё спрашиваем. */
export const useTelegramBot = (): string | null | undefined =>
  useQuery({
    queryKey: ['telegram-bot'],
    queryFn: fetchTelegramBot,
    staleTime: 5 * 60_000,
    networkMode: 'always',
  }).data
