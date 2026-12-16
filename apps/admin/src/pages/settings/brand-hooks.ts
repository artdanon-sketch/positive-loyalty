import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import type { BrandImageKind, UploadBrandImageInput, VenueBrand } from '@positive/contracts'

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
