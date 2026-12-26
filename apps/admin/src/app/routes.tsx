import type { ReactElement, ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'

import { ConnectAppPage } from '../pages/connect-app/Page'
import { ConnectPage } from '../pages/connect/Page'
import { GuestsPage } from '../pages/guests/Page'
import { HowPage } from '../pages/how/Page'
import { LoginPage } from '../pages/login/Page'
import { OfferNewPage } from '../pages/offer-new/Page'
import { OfferSpecialPage } from '../pages/offer-special/Page'
import { OffersPage } from '../pages/offers/Page'
import { OperationsPage } from '../pages/operations/Page'
import { OverviewPage } from '../pages/overview/Page'
import { PartnerPage } from '../pages/partner/Page'
import { PartnersPage } from '../pages/partners/Page'
import { PosPage } from '../pages/pos/Page'
import { PosSignInPage } from '../pages/pos-sign-in/Page'
import { ReportsPage } from '../pages/reports/Page'
import { ReviewsPage } from '../pages/reviews/Page'
import { SurveyPage } from '../pages/surveys/Page'
import { CatalogPage } from '../pages/catalog/Page'
import { SaleKindsPage } from '../pages/sale-kinds/Page'
import { BloggersPage } from '../pages/bloggers/Page'
import { SecurityPage } from '../pages/security/Page'
import { SettingsPage } from '../pages/settings/Page'
import { TabletPage } from '../pages/tablet/Page'
import { TeamPage } from '../pages/team/Page'
import { VisitCardPage } from '../pages/visit-card/Page'
import { isCashierApp } from '../shared/config/product'
import { useAuth } from '../shared/auth/auth-context'
import { useT } from '../shared/i18n'
import { AppShell } from './app-shell'

/**
 * Пока восстанавливается сессия — заставка, а не мигание экраном входа
 * перед человеком, у которого сессия жива.
 */
function RequireAuth({ children }: { children: ReactNode }): ReactElement {
  const auth = useAuth()
  const t = useT()

  if (auth.status === 'restoring') {
    return (
      <div className="splash" role="status">
        <span className="app-header__mark" aria-hidden="true" />
        <p className="state__hint">{t('auth.restoring')}</p>
      </div>
    )
  }

  if (auth.session === null && auth.status === 'offline') {
    return (
      <div className="splash" role="status">
        <span className="app-header__mark" aria-hidden="true" />
        <p className="state__title">{t('auth.offline.title')}</p>
        <p className="state__hint">{t('auth.offline.hint')}</p>
        <button type="button" className="button button--primary" onClick={auth.restore}>
          {t('common.retry')}
        </button>
        <button type="button" className="button" onClick={auth.logout}>
          {t('auth.logout')}
        </button>
      </div>
    )
  }

  if (auth.session === null) {
    return <Navigate to="/login" replace />
  }

  return <>{children}</>
}

/**
 * Домашний экран роли.
 *
 * Кассир открывает приложение, чтобы пробить чек, а не посмотреть отчёт:
 * «Обзор» ему закрыт на API и ответил бы отказом. Отправлять человека
 * на экран, который для него не работает, — худший первый кадр смены.
 */
function RoleHome(): ReactElement {
  const auth = useAuth()

  // В приложении кассира отчёты не показываются никому: иконка с названием
  // «Касса» обещает кассу, и открывать под ней выручку — сломанное обещание.
  if (isCashierApp()) {
    return <PosPage />
  }

  return auth.session?.subject.role === 'CASHIER' ? <PosPage /> : <OverviewPage />
}

/**
 * Маршруты бэк-офиса: вход, три экрана Среза 1 и касса
 * (docs/03_Бэк-офис_экраны.md, разделы 1 и 10).
 *
 * Экраны менеджера отдельными маршрутами не закрываются: запрет живёт
 * на `AdminController`, и кассир по прямой ссылке увидит отказ сервера,
 * а не подделанную клиентом «страницу без прав». Дублировать матрицу прав
 * во фронте — значит завести вторую правду о доступе.
 */
export function AppRoutes(): ReactElement {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/from-pos" element={<PosSignInPage />} />
      <Route path="/connect" element={<ConnectPage />} />
      <Route path="/tablet" element={<TabletPage />} />
      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route index element={<RoleHome />} />
        <Route path="how" element={<HowPage />} />
        <Route path="connect-app" element={<ConnectAppPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="pos" element={<PosPage />} />
        <Route path="operations" element={<OperationsPage />} />
        <Route path="guests" element={<GuestsPage />} />
        <Route path="reviews" element={<ReviewsPage />} />
        <Route path="reviews/surveys/:id" element={<SurveyPage />} />
        <Route path="offers" element={<OffersPage />} />
        <Route path="offers/new" element={<OfferNewPage />} />
        <Route path="offers/special" element={<OfferSpecialPage />} />
        <Route path="partners" element={<PartnersPage />} />
        <Route path="partners/:id" element={<PartnerPage />} />
        <Route path="bloggers" element={<BloggersPage />} />
        <Route path="sale-kinds" element={<SaleKindsPage />} />
        <Route path="catalog" element={<CatalogPage />} />
        <Route path="visit-card" element={<VisitCardPage />} />
        <Route path="team" element={<TeamPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="settings/security" element={<SecurityPage />} />
        {/* Неизвестный адрес возвращает на домашний экран роли, а не в пустоту. */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
