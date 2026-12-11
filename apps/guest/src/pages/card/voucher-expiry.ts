import type { TranslationKey } from '../../shared/i18n/dictionaries'

/** Срок подарка словами: одна подпись на плитку под картой и «Ваши подарки». */
export function voucherExpiryText(days: number, t: (key: TranslationKey) => string): string {
  return days <= 0 ? t('card.vouchers.lastDay') : `${t('card.vouchers.daysLeft')} ${String(days)}`
}
