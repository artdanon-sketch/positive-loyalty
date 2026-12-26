import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import { ClaimPromoCodeResult, ClaimPromoInviteResult, GuestPromoCodes } from '@positive/contracts'
import type { ClaimPromoInviteInput, GuestPromoCode, WalletVoucher } from '@positive/contracts'

import { useSession } from '../../shared/session/session-context'

const WALLET_KEY = ['guest', 'wallet'] as const
const PROMO_CODES_KEY = ['guest', 'promo-codes'] as const

/** Промокоды гостя: их хранит касса POSitive, поэтому список спрашивается отдельно от кошелька. */
export function usePromoCodes(): UseQueryResult<GuestPromoCodes, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: PROMO_CODES_KEY,
    queryFn: () => authGet('/guest/promo-codes', GuestPromoCodes),
    enabled: session !== null,
    staleTime: 60_000,
  })
}

export function useClaimPromoCode(): UseMutationResult<ClaimPromoCodeResult, Error, string> {
  const { authPost } = useSession()
  const show = useShowClaimed()

  return useMutation({
    mutationFn: (code) => authPost('/guest/promo-codes', { code }, ClaimPromoCodeResult),
    onSuccess: (result) => {
      if (result.ok) show(result.item)
    },
  })
}

/** Подарок по ссылке владельца. Гость мог стать участником заведения — карту спрашиваем заново. */
export function useClaimGift(): UseMutationResult<
  ClaimPromoInviteResult,
  Error,
  ClaimPromoInviteInput
> {
  const { authPost } = useSession()
  const queryClient = useQueryClient()
  const show = useShowClaimed()

  return useMutation({
    mutationFn: (gift) => authPost('/guest/promo-codes/invite', gift, ClaimPromoInviteResult),
    onSuccess: (result) => {
      if (!result.ok) return
      show(result.item)
      void queryClient.invalidateQueries({ queryKey: WALLET_KEY })
    },
  })
}

/** Код виден сразу, не дожидаясь второго ответа кассы. */
const useShowClaimed = (): ((item: GuestPromoCode) => void) => {
  const queryClient = useQueryClient()

  return (item) => {
    queryClient.setQueryData<GuestPromoCodes>(PROMO_CODES_KEY, (before) => ({
      state: 'ready',
      items: [item, ...(before?.items ?? []).filter((row) => row.id !== item.id)],
    }))
    void queryClient.invalidateQueries({ queryKey: PROMO_CODES_KEY })
  }
}

export const isLive = (item: GuestPromoCode): boolean =>
  item.status === 'active' || item.status === 'upcoming'

/**
 * Подарки без промокодов: код с телефоном гостя POSitive кладёт и в кошелёк, и гость
 * видел бы его дважды. Список промокодов не пришёл — подарки показываем все.
 */
export const useGiftsOnly = (vouchers: readonly WalletVoucher[]): readonly WalletVoucher[] => {
  const codes = new Set((usePromoCodes().data?.items ?? []).map((item) => item.code))
  return codes.size === 0 ? vouchers : vouchers.filter((voucher) => !codes.has(voucher.code))
}
