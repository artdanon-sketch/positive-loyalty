import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import type {
  BrandImageKind,
  UploadBrandImageInput,
  VenueBrand,
  VenuePlace,
  VenuePlaceInput,
} from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'

/** Вывеска заведения. docs/02, раздел 5.6.14. */
const BRAND_KEY = ['admin', 'settings', 'brand'] as const

export function useBrand(): UseQueryResult<VenueBrand, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: BRAND_KEY,
    queryFn: () => authFetch<VenueBrand>('/admin/settings/brand'),
  })
}

export type BrandChange =
  | { readonly kind: 'color'; readonly color: string | null }
  | { readonly kind: BrandImageKind; readonly image: UploadBrandImageInput | null }

export function useChangeBrand(): UseMutationResult<VenueBrand, Error, BrandChange> {
  const { authFetch } = useAuth()
  const client = useQueryClient()

  return useMutation({
    mutationFn: (change) => {
      const json = (path: string, body: object): Promise<VenueBrand> =>
        authFetch<VenueBrand>(`/admin/settings/brand/${path}`, {
          method: 'PUT',
          body: JSON.stringify(body),
          headers: { 'Content-Type': 'application/json' },
        })

      if (change.kind === 'color') {
        return json('color', { color: change.color })
      }
      return change.image === null
        ? authFetch<VenueBrand>(`/admin/settings/brand/images/${change.kind}`, { method: 'DELETE' })
        : json(`images/${change.kind}`, change.image)
    },
    onSuccess: (brand) => {
      client.setQueryData(BRAND_KEY, brand)
    },
  })
}

const PLACE_KEY = [...BRAND_KEY, 'place'] as const

/** Категория и точка на карте. docs/02, раздел 2.18. */
export function usePlace(): UseQueryResult<VenuePlace, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: PLACE_KEY,
    queryFn: () => authFetch<VenuePlace>('/admin/settings/brand/place'),
  })
}

export function useSavePlace(): UseMutationResult<VenuePlace, Error, VenuePlaceInput> {
  const { authFetch } = useAuth()
  const client = useQueryClient()

  return useMutation({
    mutationFn: (place) =>
      authFetch<VenuePlace>('/admin/settings/brand/place', {
        method: 'PUT',
        body: JSON.stringify(place),
        headers: { 'Content-Type': 'application/json' },
      }),
    onSuccess: (place) => {
      client.setQueryData(PLACE_KEY, place)
    },
  })
}
