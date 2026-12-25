import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import { AdminReferralCash } from '@positive/contracts'
import type {
  AdjustPointsInput,
  AdjustPointsResult,
  ReferralPayoutInput,
  ReferralPayoutResult,
  ReferralRewardMode,
  GuestNoteResult,
  GuestTagsResult,
} from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'

/**
 * Действия в карточке гостя: баллы вручную, заметка, теги. docs/02, разделы 5.2.3–5.2.5.
 * После каждого карточка перечитывается — изменение видно сразу.
 */

/** Баллы вручную. Ключ повтора приходит от формы: один ключ на одно намерение. */
export function useAdjustPoints(
  guestId: string,
): UseMutationResult<AdjustPointsResult, Error, { key: string; input: AdjustPointsInput }> {
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ key, input }) =>
      authFetch<AdjustPointsResult>(`/admin/guests/${encodeURIComponent(guestId)}/points`, {
        method: 'POST',
        body: JSON.stringify(input),
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'guest-card', guestId] })
      void queryClient.invalidateQueries({ queryKey: ['admin', 'guests'] })
      void queryClient.invalidateQueries({ queryKey: ['admin', 'network-guest', guestId] })
      void queryClient.invalidateQueries({ queryKey: ['admin', 'network-guests'] })
    },
  })
}

export function useSaveNote(guestId: string): UseMutationResult<GuestNoteResult, Error, string> {
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (text) =>
      authFetch<GuestNoteResult>(`/admin/guests/${encodeURIComponent(guestId)}/note`, {
        method: 'PUT',
        body: JSON.stringify({ text }),
        headers: { 'Content-Type': 'application/json' },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'guest-card', guestId] })
    },
  })
}

/** Теги гостя — набором целиком. */
export function useSetGuestTags(
  guestId: string,
): UseMutationResult<GuestTagsResult, Error, readonly string[]> {
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (tagIds) =>
      authFetch<GuestTagsResult>(`/admin/guests/${encodeURIComponent(guestId)}/tags`, {
        method: 'PUT',
        body: JSON.stringify({ tagIds }),
        headers: { 'Content-Type': 'application/json' },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'guest-card', guestId] })
      void queryClient.invalidateQueries({ queryKey: ['admin', 'guests'] })
    },
  })
}

/**
 * Награда за друзей: баллами или деньгами, к выплате, история. docs/02, раздел 5.6.9.
 * Только владелец — сервер ответит 403 остальным, поэтому запрос и не делаем.
 */
const referralCashKey = (guestId: string): readonly unknown[] => [
  'admin',
  'guest-card',
  guestId,
  'referral-cash',
]

export function useReferralCash(
  guestId: string,
  enabled: boolean,
): UseQueryResult<AdminReferralCash, Error> {
  const { authFetch } = useAuth()

  return useQuery({
    queryKey: referralCashKey(guestId),
    // Ответ сверяется со схемой: незнакомая форма — ошибка этого блока, а не
    // упавшая карточка гостя целиком.
    queryFn: async () =>
      AdminReferralCash.parse(
        await authFetch<unknown>(`/admin/guests/${encodeURIComponent(guestId)}/referral-cash`),
      ),
    enabled,
  })
}

export function useSetReferralMode(
  guestId: string,
): UseMutationResult<AdminReferralCash, Error, ReferralRewardMode> {
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (mode) =>
      authFetch<AdminReferralCash>(
        `/admin/guests/${encodeURIComponent(guestId)}/referral-cash/mode`,
        {
          method: 'PUT',
          body: JSON.stringify({ mode }),
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(referralCashKey(guestId), data)
    },
  })
}

/** «Выплачено». Ключ повтора — от формы: один ключ на одно намерение. */
export function useReferralPayout(
  guestId: string,
): UseMutationResult<ReferralPayoutResult, Error, { key: string; input: ReferralPayoutInput }> {
  const { authFetch } = useAuth()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ key, input }) =>
      authFetch<ReferralPayoutResult>(
        `/admin/guests/${encodeURIComponent(guestId)}/referral-cash/payouts`,
        {
          method: 'POST',
          body: JSON.stringify(input),
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: referralCashKey(guestId) })
    },
  })
}
