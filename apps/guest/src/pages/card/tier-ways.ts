import type { WalletMembership } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n/dictionaries'
import type { Formatters } from '../../shared/i18n/i18n-context'

/** «ещё 2 500 ฿ покупок или ещё визитов: 3» — условия статуса «любое из», называем оба. */
export const tierWays = (
  next: NonNullable<WalletMembership['nextTier']>,
  t: (key: TranslationKey) => string,
  format: Pick<Formatters, 'bahtShort'>,
): string =>
  [
    next.spentLeft === null
      ? null
      : t('card.tier.spentLeft').replace('{amount}', format.bahtShort(next.spentLeft)),
    next.visitsLeft === null
      ? null
      : t('card.tier.visitsLeft').replace('{n}', String(next.visitsLeft)),
  ]
    .filter((way) => way !== null)
    .join(` ${t('card.tier.or')} `)
