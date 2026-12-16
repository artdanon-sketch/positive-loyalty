import { useState } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'

/**
 * Ошибка, которую надо показать вместо экрана; null — показывать нечего.
 *
 * ДЕРЖИТСЯ, ПОКА ДАННЫЕ НЕ ПРИШЛИ. На время повтора запрос без данных возвращается в
 * «загрузка» и ошибку забывает: экран мигал бы заставкой, а паузы между попытками каждый раз
 * начинались заново. Данные уже есть — сорвавшийся опрос их не прячет.
 */
export function useTrouble(query: Pick<UseQueryResult, 'data' | 'error'>): unknown {
  const [kept, setKept] = useState<unknown>(null)
  const current = query.data !== undefined ? null : (query.error ?? kept)

  if (current !== kept) {
    setKept(current)
  }

  return current
}
