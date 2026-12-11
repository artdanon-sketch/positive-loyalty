import type { ReactElement } from 'react'
import type { WalletMembership } from '@positive/contracts'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'

/**
 * «Баллы сгорят такого-то числа» на карте заведения. docs/02, раздел 2.1.
 *
 * ЗАРАНЕЕ, А НЕ ПОСТФАКТУМ. Сгоревшие молча баллы — это не экономия заведения,
 * а обиженный человек у стойки: он копил и не знал, что у накоплений есть срок.
 *
 * ТОЛЬКО БЛИЖАЙШАЯ ПАРТИЯ И ТОЛЬКО КОГДА ЕСТЬ ЧТО ТЕРЯТЬ. Заведений без срока
 * жизни баллов большинство, и постоянная строка «ничего не сгорит» на карте
 * только шумит.
 *
 * Баллами, как баланс на карте (вид A+C): «120 баллов сгорят 31.12».
 */
export function ExpiryNote({ membership }: { membership: WalletMembership }): ReactElement | null {
  const t = useT()
  const format = useFormat()

  if (membership.expiring === null) {
    return null
  }

  return (
    <span className="venue-card__expiry">
      {t('hero.expiring')
        .replace('{points}', format.points(membership.expiring.points))
        .replace('{date}', format.date(membership.expiring.at))}
    </span>
  )
}
