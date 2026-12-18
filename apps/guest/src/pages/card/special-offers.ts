import type { WalletSpecial, WalletVoucher } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n/dictionaries'

/** Подарок, который сервер назвал спецпредложением (`wallet?offers=1`). */
export type SpecialVoucher = WalletVoucher & { readonly special: WalletSpecial }

export const isSpecial = (voucher: WalletVoucher): voucher is SpecialVoucher =>
  voucher.special !== undefined && voucher.special !== null

/**
 * Подарки для списков «Подарки» и «От соседей»: всё, кроме спецпредложения,
 * уже показанного карточкой на этой странице (`shownGrantId`). Остальные
 * спецпредложения — включая второе на то же заведение — показываем обычными
 * подарками, иначе гость о них не узнал бы: карточка на главной одна, прочие
 * видны только здесь (договорённость с главной гостя, 16.12.2026).
 */
export const plainVouchers = (
  vouchers: readonly WalletVoucher[],
  shownGrantId?: string,
): WalletVoucher[] => vouchers.filter((voucher) => voucher.grantId !== shownGrantId)

/**
 * Что показать на странице заведения — одно: чем можно воспользоваться сейчас, из них
 * ближайшее к концу, при равном сроке — здешнее. Своё или «купил здесь —
 * скидка у соседа» (`partner`): гость заплатил тут и ждёт предложения тут, даже если во
 * втором заведении ещё не состоит. Остальные — в «Подарках».
 */
export const venueSpecial = (
  vouchers: readonly WalletVoucher[],
  tenantId: string,
): SpecialVoucher | null =>
  vouchers
    .filter(isSpecial)
    .filter((voucher) => voucher.tenantId === tenantId || voucher.partner === true)
    .sort(
      (a, b) =>
        Number(a.special.startsInSec > 0) - Number(b.special.startsInSec > 0) ||
        a.special.endsInSec - b.special.endsInSec ||
        Number(a.tenantId !== tenantId) - Number(b.tenantId !== tenantId),
    )[0] ?? null

const MINUTE = 60
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** «1 д 4 ч», «3 ч 20 мин», «12 мин». Меньше минуты — «1 мин»: ноль пугал бы раньше срока. */
export const timeLeft = (seconds: number, t: (key: TranslationKey) => string): string => {
  const days = Math.floor(seconds / DAY)
  const hours = Math.floor((seconds % DAY) / HOUR)
  const minutes = Math.max(1, Math.floor((seconds % HOUR) / MINUTE))
  const part = (count: number, unit: TranslationKey): string => `${String(count)} ${t(unit)}`

  if (days > 0) {
    return hours === 0
      ? part(days, 'offer.days')
      : `${part(days, 'offer.days')} ${part(hours, 'offer.hours')}`
  }
  return hours > 0
    ? `${part(hours, 'offer.hours')} ${part(minutes, 'offer.minutes')}`
    : part(minutes, 'offer.minutes')
}
