import type { ReactElement } from 'react'
import type { GuestPromoCode } from '@positive/contracts'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { isLive } from '../hooks'
import { promoBenefit, promoTerms, promoWhen } from '../promo-text'

/** Промокод карточкой: что даёт, код, где и до какого числа. У прошедшего — только что это было и почему всё. */
export function PromoCodeCard({ item }: { item: GuestPromoCode }): ReactElement {
  const t = useT()
  const format = useFormat()
  const live = isLive(item)

  return (
    <li className={`voucher promo-code${live ? '' : ' promo-code--past'}`}>
      <div className="voucher__head">
        <b className="voucher__title">{promoBenefit(item, t, format)}</b>
        <span className="voucher__venue">{item.venues.join(' · ')}</span>
      </div>
      <b className="voucher__code">{item.code}</b>
      <span className="promo-code__when">{promoWhen(item, t, format)}</span>
      {live ? (
        <ul className="voucher__steps">
          {promoTerms(item, t, format).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
    </li>
  )
}
