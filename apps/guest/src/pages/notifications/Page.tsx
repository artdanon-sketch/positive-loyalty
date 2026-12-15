import { useEffect } from 'react'
import type { ReactElement } from 'react'

import { useT } from '../../shared/i18n/i18n-context'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { markBellSeen } from '../../shared/notifications/bell-seen'
import { ReviewReplies } from '../card/components/review-replies'
import { VenueNews } from '../card/components/venue-news'
import { VoucherList } from '../card/components/voucher-list'
import { useGuestNews, useWallet } from '../card/hooks'

/**
 * «Уведомления» — колокольчик главной. Что заведения сказали гостю: новости, ответы
 * на отзывы и подарки с кодами (у UDS это «сертификаты» в ленте уведомлений).
 *
 * Открыл экран — колокольчик гаснет (bell-seen.ts). Пусто — так и пишем, а не
 * показываем голый экран: гость нажал на колокольчик и ждёт ответа.
 */
export function Page(): ReactElement {
  const t = useT()
  const news = useGuestNews()
  const wallet = useWallet()
  const vouchers = wallet.data?.vouchers ?? []
  const empty =
    news.isSuccess && news.data.items.length === 0 && wallet.isSuccess && vouchers.length === 0

  useEffect(() => {
    markBellSeen()
  }, [])

  return (
    <main className="card screen">
      <ScreenHead title={t('notifications.title')} back />
      {vouchers.length > 0 ? <VoucherList vouchers={vouchers} /> : null}
      <VenueNews />
      <ReviewReplies />
      {empty ? (
        <section className="card__state">
          <h2 className="card__stateTitle">{t('notifications.empty.title')}</h2>
          <p className="card__stateHint">{t('notifications.empty.text')}</p>
        </section>
      ) : null}
    </main>
  )
}
