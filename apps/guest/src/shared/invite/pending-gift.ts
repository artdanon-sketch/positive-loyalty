import { ClaimPromoInviteInput } from '@positive/contracts'

/**
 * Подарок по одноразовой ссылке владельца: `/?venue={заведение}&gift={ключ}`. docs/02, раздел 2.19.
 *
 * Открывают до входа, как и приглашение друга (pending-invite.ts), но лежит отдельно и живёт
 * дольше: ключ забываем только после ясного ответа. Связь моргнула — подарок не пропадёт.
 */

const STORAGE_KEY = 'positive.guest.gift'

/** На «Мои промокоды» уводим один раз за запуск: иначе при сбое гость не вышел бы на карту. */
let shown = false

/** true — в адресе был подарок (даже битый): приглашением друга его не считать. */
export const captureGift = (params: URLSearchParams): boolean => {
  if (!params.has('gift')) {
    return false
  }

  const gift = ClaimPromoInviteInput.safeParse({
    tenantId: params.get('venue'),
    key: params.get('gift'),
  })
  if (gift.success) {
    shown = false
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(gift.data))
    } catch {
      // Приватный режим: до входа подарок не доживёт, ссылку можно открыть ещё раз.
    }
  }
  return true
}

export const readGift = (): ClaimPromoInviteInput | null => {
  try {
    const parsed = ClaimPromoInviteInput.safeParse(
      JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null'),
    )
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export const clearGift = (): void => {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Нечего стирать.
  }
}

/** Пора ли открыть «Мои промокоды». Чтение без побочного действия: React зовёт его дважды. */
export const giftWaiting = (): boolean => !shown && readGift() !== null

export const giftShown = (): void => {
  shown = true
}
