import { useEffect } from 'react'
import type { ReactElement } from 'react'

import { useT } from '../../shared/i18n/i18n-context'
import { EmptyState } from '../../shared/empty-state'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { markBellSeen } from '../../shared/notifications/bell-seen'
import { ReviewReplies } from '../card/components/review-replies'
import { VenueNews } from '../card/components/venue-news'
import { VoucherList } from '../card/components/voucher-list'
import { useGuestNews, useWallet } from '../card/hooks'
import { useUnreadMessages } from '../messages/hooks'
import { MenuLink } from '../profile/components/menu-link'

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
  const messages = useUnreadMessages()
  const empty =
    messages === 0 &&
    news.isSuccess &&
    news.data.items.length === 0 &&
    wallet.isSuccess &&
    vouchers.length === 0

  // Прочитано то, что показали: новости пришли — запоминаем самую свежую.
  useEffect(() => {
    if (news.data !== undefined) {
      markBellSeen(news.data.items)
    }
  }, [news.data])

  return (
    <main className="card screen">
      <ScreenHead title={t('notifications.title')} back />
      {messages > 0 ? (
        <nav className="menu" aria-label={t('profile.messages')}>
          <MenuLink to="/messages" icon="💬" label={t('dialogs.fresh')} count={messages} />
        </nav>
      ) : null}
      {vouchers.length > 0 ? <VoucherList vouchers={vouchers} /> : null}
      <VenueNews />
      <ReviewReplies />
      {empty ? (
        <EmptyState title={t('notifications.empty.title')} text={t('notifications.empty.text')} />
      ) : null}
    </main>
  )
}
