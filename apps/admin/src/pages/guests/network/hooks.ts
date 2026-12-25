import type { NetworkGuestCard, NetworkGuestsList } from '@positive/contracts'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'

import { useAuth } from '../../../shared/auth/auth-context'
import { useLocale } from '../../../shared/i18n'
import { GUESTS_PAGE_SIZE } from '../hooks'

/** Гости всех заведений владельца, каждый один раз. docs/02, раздел 5.2.6. */
export function useNetworkGuests(
  offset: number,
  search: string,
  venue: string | null,
): UseQueryResult<NetworkGuestsList, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: ['admin', 'network-guests', search, venue, offset],
    queryFn: () => {
      const params = new URLSearchParams({
        limit: String(GUESTS_PAGE_SIZE),
        offset: String(offset),
        ...(search === '' ? {} : { q: search }),
        ...(venue === null ? {} : { venue }),
      })

      return authFetch<NetworkGuestsList>(`/admin/network/guests?${params.toString()}`)
    },
    placeholderData: keepPreviousData,
  })
}

export function useNetworkGuest(guestId: string): UseQueryResult<NetworkGuestCard, Error> {
  const { authFetch } = useAuth()
  const locale = useLocale()

  return useQuery({
    queryKey: ['admin', 'network-guest', guestId, locale],
    queryFn: () =>
      authFetch<NetworkGuestCard>(
        `/admin/network/guests/${encodeURIComponent(guestId)}?locale=${locale}`,
      ),
  })
}
