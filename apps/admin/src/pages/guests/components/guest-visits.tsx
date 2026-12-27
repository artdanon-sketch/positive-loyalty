import type { ReactElement } from 'react'
import { visitItemWords } from '@positive/contracts'

import { fill } from '../../../shared/format/fill'
import { formatShortDate } from '../../../shared/format/format'
import { useLocale, useT } from '../../../shared/i18n'
import { useVisitGuest } from '../../pos/visit-hooks'

/** Карточка посещений гостя — там, где у остальных баллы. Отмечают и выдают на кассе. */
export function GuestVisits({ membershipId }: { membershipId: string }): ReactElement | null {
  const t = useT()
  const locale = useLocale()
  const { data } = useVisitGuest(membershipId)

  if (data === undefined) {
    return null
  }

  return (
    <section aria-labelledby="guest-visits-title">
      <h3 className="guest-card__section" id="guest-visits-title">
        {t('nav.visitCard')}
      </h3>
      <p>
        <b>{fill(t('pos.visits.count'), { done: data.done, needed: data.needed })}</b>
        {' · '}
        {fill(t('pos.visits.left'), { left: Math.max(0, data.needed - data.done) })}
      </p>
      {data.gifts.map((gift) => (
        <p key={gift.id}>
          🎁 {t('pos.visits.ready')}: {visitItemWords(gift.item, locale)},{' '}
          {fill(t('pos.visits.since'), { date: formatShortDate(gift.issuedAt) })}
        </p>
      ))}
    </section>
  )
}
