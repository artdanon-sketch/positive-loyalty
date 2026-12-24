import { ORDER_NUMBER_FRAGMENT, OrderTicketIssued } from '@positive/contracts'
import { useCallback } from 'react'

import { useSession } from '../session/session-context'

/**
 * Адрес сайта с одноразовым билетом гостя — или отказ, и тогда открывают голый адрес.
 * `null` — билет не положен: гость не участник заведения. Билет — вход в имя и телефон гостя:
 * не хранить, не писать в журнал.
 */
export function useOrderTicket(
  venueId: string | null,
  orderNumber: number | null,
): (() => Promise<string>) | null {
  const { authPost, session } = useSession()

  const issue = useCallback(async (): Promise<string> => {
    const { url } = await authPost(
      `/guest/venues/${encodeURIComponent(venueId ?? '')}/order-ticket`,
      {},
      OrderTicketIssued,
    )
    return orderNumber === null ? url : `${url}&${ORDER_NUMBER_FRAGMENT}=${String(orderNumber)}`
  }, [authPost, orderNumber, venueId])

  return venueId === null || session === null ? null : issue
}
