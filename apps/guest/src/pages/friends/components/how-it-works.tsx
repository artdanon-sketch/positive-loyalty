import type { ReactElement } from 'react'
import type { VenueFriends } from '@positive/contracts'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'

/**
 * За что платят — ровно как считает сервер. Владелец 16.12.2026: «делай ฿100 и 5% с покупок
 * своего круга».
 *
 * НА ПЕРВОЙ ПОКУПКЕ — И ТО И ДРУГОЕ: `grantReferral` до начисления, `shares.give` после, по
 * одному и тому же чеку. Лимит — только у разовой награды. Процент — с уплаченного деньгами:
 * с оплаты баллами его нет (referral-shares.service.ts).
 */
export function HowItWorks({
  friends,
  cash,
}: {
  friends: VenueFriends | undefined
  cash: boolean
}): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const pct = friends?.circles.find((circle) => circle.level === 1)?.pct ?? 0

  if (friends === undefined || (friends.reward === 0 && pct === 0)) {
    return null
  }

  return (
    <section className="how" aria-labelledby="how-title">
      <h2 className="card__sectionTitle" id="how-title">
        {t('friends.how')}
      </h2>
      <ul className="how__list">
        {friends.reward === 0 ? null : (
          <li>
            <b data-numeric="">
              {cash ? format.bahtShort(friends.reward) : format.pointsNumber(friends.reward)}
            </b>
            <span>{t('friends.how.reward').replace('{n}', String(friends.rewardLimit))}</span>
          </li>
        )}
        {pct === 0 ? null : (
          <li>
            <b data-numeric="">{format.percent(pct)}%</b>
            <span>{t(friends.reward === 0 ? 'friends.how.share' : 'friends.how.shareToo')}</span>
          </li>
        )}
      </ul>
      {pct === 0 ? null : <p className="how__note">{t('friends.how.money')}</p>}
    </section>
  )
}
