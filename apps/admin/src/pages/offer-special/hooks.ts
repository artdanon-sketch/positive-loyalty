import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import type { OfferVenues } from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'

/** Свои заведения и блюда их витрин: где покупают, где действует, что подарить. */
export function useOfferVenues(): UseQueryResult<OfferVenues, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: ['admin', 'offer-venues'],
    queryFn: () => authFetch<OfferVenues>('/admin/offers/venues'),
  })
}
