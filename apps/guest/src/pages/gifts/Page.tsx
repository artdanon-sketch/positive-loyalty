import type { ReactElement } from 'react'

import { useT } from '../../shared/i18n/i18n-context'
import { EmptyState } from '../../shared/empty-state'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { PromoList } from '../card/components/promo-list'
import { VoucherList } from '../card/components/voucher-list'
import { useWallet } from '../card/hooks'
import { useGiftsOnly } from '../promo-codes/hooks'

/**
 * «Мои подарки» — все промокоды гостя одним списком (у UDS — «Мои сертификаты»),
 * и ниже то, что можно забрать прямо сейчас. Плитка главной и строка профиля ведут сюда.
 */
export function Page(): ReactElement {
  const t = useT()
  const wallet = useWallet()
  const vouchers = useGiftsOnly(wallet.data?.vouchers ?? [])

  return (
    <main className="card screen">
      <ScreenHead title={t('gifts.title')} back />
      {vouchers.length > 0 ? (
        <VoucherList vouchers={vouchers} />
      ) : wallet.isSuccess ? (
        <EmptyState
          title={t('gifts.empty.title')}
          text={t('gifts.empty.text')}
          action={{ to: '/venues', label: t('gifts.empty.action') }}
        />
      ) : null}
      <PromoList />
    </main>
  )
}
