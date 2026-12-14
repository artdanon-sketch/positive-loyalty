import type { ReactElement } from 'react'
import type { WalletVoucher } from '@positive/contracts'

import { useT } from '../../../shared/i18n/i18n-context'
import { voucherExpiryText } from '../voucher-expiry'

/**
 * «От соседей» — подарки по партнёрству (docs/07): заведение-сосед дарит гостю что-то за
 * покупку здесь. Владелец 15.12.2026: «гость поел — получил бонус, далее пошёл в другое
 * место, где предлагают ему бонус».
 *
 * Показываются на карте любого другого заведения: подарок действует у соседа, а гость
 * смотрит на карту того места, где только что заплатил. На карте самого соседа этот
 * подарок — обычной плиткой «Ваши подарки».
 *
 * Кто дарит, что, до какого дня и как получить — здесь; код крупно — ниже, в «Ваших
 * подарках», куда ведёт ссылка.
 */
export function NeighbourGifts({
  tenantId,
  vouchers,
}: {
  tenantId: string
  vouchers: readonly WalletVoucher[]
}): ReactElement | null {
  const t = useT()
  const gifts = vouchers.filter(
    (voucher) => voucher.partner === true && voucher.tenantId !== tenantId,
  )

  if (gifts.length === 0) {
    return null
  }

  return (
    <section className="neighbours" aria-labelledby="neighbours-title">
      <h2 className="neighbours__title" id="neighbours-title">
        {t('neighbours.title')}
      </h2>
      <ul className="neighbours__list">
        {gifts.map((gift) => (
          <li className="neighbours__gift" key={gift.grantId}>
            <span className="neighbours__from">
              <span aria-hidden="true">🎁 </span>
              {t('neighbours.gives').replace('{venue}', gift.venue)}
            </span>
            <b className="neighbours__what">{gift.title ?? t('card.vouchers.noTitle')}</b>
            <span className="neighbours__expiry">{voucherExpiryText(gift.expiresInDays, t)}</span>
            {gift.howTo.length > 0 ? (
              <ol className="neighbours__steps">
                {gift.howTo.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            ) : null}
            <a className="neighbours__code" href="#card-vouchers-title">
              {t('neighbours.code').replace('{code}', gift.code)}
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}
