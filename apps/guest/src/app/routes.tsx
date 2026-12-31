import type { ReactElement, ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'

import { DiscountMoment } from '../pages/card/components/discount-moment'
import { Page as CardPage } from '../pages/card/Page'
import { Page as CardsPage } from '../pages/cards/Page'
import { Page as DialogPage } from '../pages/dialog/Page'
import { Page as FriendsPage } from '../pages/friends/Page'
import { Page as GiftPage } from '../pages/gift/Page'
import { Page as GiftsPage } from '../pages/gifts/Page'
import { Page as HistoryPage } from '../pages/history/Page'
import { Page as MessagesPage } from '../pages/messages/Page'
import { Page as NotificationsPage } from '../pages/notifications/Page'
import { Page as OrderPage } from '../pages/order/Page'
import { Page as OrdersPage } from '../pages/orders/Page'
import { Page as ProfilePage } from '../pages/profile/Page'
import { Page as PromoCodesPage } from '../pages/promo-codes/Page'
import { Page as ScanPage } from '../pages/scan/Page'
import { Page as SignInPage } from '../pages/signin/Page'
import { Page as SiteLinkConfirmPage } from '../pages/site-link/Confirm'
import { Page as SiteLinkLandingPage } from '../pages/site-link/Landing'
import { Page as SpendPage } from '../pages/spend/Page'
import { Page as StatusPage } from '../pages/status/Page'
import { Page as VenuesPage } from '../pages/venues/Page'
import { Trouble } from '../shared/errors/trouble'
import { useSession } from '../shared/session/session-context'
import { readSiteLink } from '../shared/site-link/pending-site-link'
import { useT } from '../shared/i18n/i18n-context'
import { useTelegramAutoLogin } from '../shared/telegram/use-telegram-auto-login'
import { TelegramBack } from '../shared/telegram/telegram-back'
import { AppShell } from './shell/app-shell'

/**
 * Пока восстанавливается сессия — заставка, а не мигание экраном входа
 * перед гостем, у которого карта уже открыта.
 */
function RequireGuest({ children }: { children: ReactNode }): ReactElement {
  const session = useSession()
  const t = useT()
  // Внутри Telegram вход происходит сам: подпись уже в окне, спрашивать нечего.
  const telegram = useTelegramAutoLogin()

  if (session.status === 'restoring' || telegram === 'trying') {
    return (
      <div className="splash" role="status">
        <span className="card__mark" aria-hidden="true" />
        <p className="card__stateHint">{t('card.restoring')}</p>
      </div>
    )
  }

  // Вход был, а войти не вышло: причина и что делать — вместо кнопок входа.
  if (session.session === null && session.status === 'failed') {
    return (
      <main className="card">
        <Trouble error={session.failure} onRetry={session.restore} />
      </main>
    )
  }

  if (session.session === null) {
    return <Navigate to="/signin" replace />
  }

  return <>{children}</>
}

/**
 * Гость открыл заявку сайта до входа (Telegram, программа, вход в браузере) — после входа карта
 * открывается не на главной, а на «Подключить карту к заказу?». Код живёт в localStorage 10 минут.
 */
function SiteLinkFirst({ children }: { children: ReactNode }): ReactElement {
  return readSiteLink() === null ? <>{children}</> : <Navigate to="/link" replace />
}

export function AppRoutes(): ReactElement {
  return (
    <>
      <TelegramBack />
      <Routes>
        <Route path="/signin" element={<SignInPage />} />
        {/* Заказ на сайте → карта: QR и кнопка ведут сюда без входа; подтверждает вошедший. */}
        <Route path="/l/:code" element={<SiteLinkLandingPage />} />
        <Route
          path="/link"
          element={
            <RequireGuest>
              <SiteLinkConfirmPage />
            </RequireGuest>
          }
        />
        {/* Пять вкладок нижнего меню и вложенные экраны — внутри каркаса с меню. */}
        <Route
          element={
            <RequireGuest>
              <SiteLinkFirst>
                <AppShell />
              </SiteLinkFirst>
            </RequireGuest>
          }
        >
          <Route path="/" element={<CardPage />} />
          <Route path="/venues" element={<VenuesPage />} />
          <Route path="/cards" element={<CardsPage />} />
          <Route path="/friends" element={<FriendsPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/spend" element={<SpendPage />} />
          <Route path="/status" element={<StatusPage />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/gifts" element={<GiftsPage />} />
          <Route path="/promo-codes" element={<PromoCodesPage />} />
          <Route path="/gift/:id" element={<GiftPage />} />
          <Route path="/messages" element={<MessagesPage />} />
        </Route>
        {/* Сканер — во весь экран, без меню: камере нужен экран, пальцу — рамка. */}
        <Route
          path="/scan"
          element={
            <RequireGuest>
              <ScanPage />
            </RequireGuest>
          }
        />
        {/* Меню заведения — тоже во весь экран: внутри сайт, у него своя корзина внизу. */}
        <Route
          path="/order"
          element={
            <RequireGuest>
              <OrderPage />
            </RequireGuest>
          }
        />
        {/* Переписка с заведением: поле ввода — на клавиатуре, меню под ним мешало бы. */}
        <Route
          path="/messages/:tenantId"
          element={
            <RequireGuest>
              <DialogPage />
            </RequireGuest>
          }
        />
        {/* Неизвестный адрес возвращаем на карту: она — главный экран гостя. */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {/* После экранов: его эффект — последний, и фокус остаётся на поздравлении. */}
      <DiscountMoment />
    </>
  )
}
