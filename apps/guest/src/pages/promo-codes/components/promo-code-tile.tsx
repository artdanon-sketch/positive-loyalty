import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useFormat, useT } from '../../../shared/i18n/i18n-context'
import { isLive, usePromoCodes } from '../hooks'
import { promoBenefit, promoWhen } from '../promo-text'

/**
 * «Мои промокоды» на главной: ближайший код и дорога к остальным. Кодов нет — зовёт ввести:
 * иначе гость с кодом из сообщения не узнал бы, куда его вписать (владелец 25.12.2026:
 * «в программе лояльности я не вижу промокоды»). Заведения не на кассе POSitive — плитки нет.
 */
export function PromoCodeTile(): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const codes = usePromoCodes()

  if (codes.data === undefined || codes.data.state === 'off') {
    return null
  }

  const live = codes.data.items.filter(isLive)
  const [first] = live

  return (
    <Link className="perk perk--promo" to="/promo-codes">
      <span className="perk__title">
        <span aria-hidden="true">🎟 </span>
        {t('promoCodes.title')}
      </span>
      {first === undefined ? (
        <span className="perk__note">{t('promoCodes.tileEmpty')}</span>
      ) : (
        <>
          <span className="perk__row">
            <b className="perk__code">{first.code}</b>
            <span>{promoBenefit(first, t, format)}</span>
          </span>
          <span className="perk__note">
            {promoWhen(first, t, format)}
            {live.length > 1
              ? ` · ${t('voucherTile.more').replace('{n}', String(live.length - 1))}`
              : ''}
          </span>
        </>
      )}
    </Link>
  )
}
