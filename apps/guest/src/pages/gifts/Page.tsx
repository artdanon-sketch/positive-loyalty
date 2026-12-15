import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useT } from '../../shared/i18n/i18n-context'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { PromoList } from '../card/components/promo-list'
import { VoucherList } from '../card/components/voucher-list'
import { useWallet } from '../card/hooks'

/**
 * «Мои подарки» — все промокоды гостя одним списком (у UDS — «Мои сертификаты»),
 * и ниже то, что можно забрать прямо сейчас. Плитка главной и строка профиля ведут сюда.
 */
export function Page(): ReactElement {
  const t = useT()
  const wallet = useWallet()
  const vouchers = wallet.data?.vouchers ?? []

  return (
    <main className="card screen">
      <ScreenHead title={t('gifts.title')} back />
      {vouchers.length > 0 ? (
        <VoucherList vouchers={vouchers} />
      ) : wallet.isSuccess ? (
        <section className="card__state">
          <h2 className="card__stateTitle">{t('gifts.empty.title')}</h2>
          <p className="card__stateHint">{t('gifts.empty.text')}</p>
          <Link className="row-button" to="/venues">
            {t('gifts.empty.action')}
          </Link>
        </section>
      ) : null}
      <PromoList />
    </main>
  )
}
