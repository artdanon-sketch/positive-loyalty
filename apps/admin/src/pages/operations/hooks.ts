import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import type { AdminLedgerList, LedgerType } from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'

export const OPERATIONS_PAGE_SIZE = 20

/**
 * Страница журнала. `placeholderData: keepPreviousData` — чтобы при листании
 * таблица не схлопывалась в скелет: старая страница видна, пока едет новая.
 *
 * `detail=1` — смысл записи, гость и номер чека кассы (круг 2, В2 и В3). API старше
 * фронта на `detail` ответит 400 (строгий разбор запроса), поэтому выкладка — API,
 * потом бэк-офис. Поля без значения экран переживает: подпись по типу, гость «—».
 */
export function useLedgerPage(
  offset: number,
  type: LedgerType | null,
): UseQueryResult<AdminLedgerList, Error> {
  const { authFetch } = useAuth()
  const params = new URLSearchParams({
    limit: String(OPERATIONS_PAGE_SIZE),
    offset: String(offset),
    detail: '1',
    ...(type === null ? {} : { type }),
  })

  return useQuery({
    queryKey: ['admin', 'ledger', offset, type],
    queryFn: () => authFetch<AdminLedgerList>(`/admin/ledger?${params.toString()}`),
    placeholderData: keepPreviousData,
  })
}
