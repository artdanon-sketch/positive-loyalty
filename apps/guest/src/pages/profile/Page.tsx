import type { ReactElement } from 'react'
import type { GuestLoginMethod } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n/dictionaries'
import { useT } from '../../shared/i18n/i18n-context'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { useSession } from '../../shared/session/session-context'
import { collectsPoints } from '../../shared/venue/visits'
import { SkinPicker, ThemeToggle } from '../../shared/theme/theme-toggle'
import { installedBuild } from '../../shared/update/app-update'
import { CardLanguage } from '../card/components/card-language'
import { InstallCard } from '../card/components/install-card'
import { NotifyCard } from '../card/components/notify-card'
import { ProfileCard } from '../card/components/profile-card'
import {
  forgetSelectedVenue,
  useLogins,
  useMe,
  useActiveOrders,
  useHasOrders,
  useWallet,
} from '../card/hooks'
import { nameInitial } from '../card/venue-tone'
import { releaseNativeDevice } from '../../shared/push/native-push'
import { releaseWebPush } from '../../shared/push/web-push'
import { useUnreadMessages } from '../messages/hooks'
import { useGiftsOnly, usePromoCodes } from '../promo-codes/hooks'
import { SavingsCard } from './savings-card'
import { LinkLogins } from './components/link-logins'
import { MenuLink } from './components/menu-link'
import { OtherPhone } from './components/other-phone'
import { PointsNotices } from './components/points-notices'
import { SurveyNotices } from './components/survey-notices'

/**
 * «Профиль» — всё о себе и всё, что нужно реже, чем раз в визит (у UDS — пятая вкладка).
 *
 * Сверху — кто я и сколько сэкономил, ниже способы входа и меню строками:
 * промокод, сообщения, заказы, подарки, история, обратная связь. Внизу — «О себе»
 * (имя, язык), оформление, установка, уведомления и выход.
 *
 * «Мой город» и баннеры UDS не повторяем: все заведения BonusOK на Пхукете,
 * а баннер без содержания — реклама самих себя.
 */
const METHOD_LABEL: Readonly<Record<GuestLoginMethod, TranslationKey>> = {
  PHONE: 'profile.login.phone',
  GOOGLE: 'profile.login.google',
  TELEGRAM: 'profile.login.telegram',
  LINE: 'profile.login.line',
}

export function Page(): ReactElement {
  const t = useT()
  const session = useSession()
  const me = useMe()
  const logins = useLogins()
  const wallet = useWallet()
  const points = collectsPoints(wallet.data?.memberships ?? [])
  const name = me.data?.displayName?.trim() ?? ''
  const gifts = useGiftsOnly(wallet.data?.vouchers ?? []).length
  // Ни одно заведение гостя не на кассе POSitive — вписать код некуда.
  const promoCodesOff = usePromoCodes().data?.state === 'off'
  const hasOrders = useHasOrders()
  const activeOrders = useActiveOrders().length
  const unread = useUnreadMessages()
  const build = installedBuild()

  return (
    <main className="card screen">
      <ScreenHead title={t('nav.profile')} />

      <section className="me-head">
        <span className="me-head__avatar" aria-hidden="true">
          {name === '' ? '•' : nameInitial(name)}
        </span>
        <span className="me-head__text">
          <b className="me-head__name">{name === '' ? t('profile.noName') : name}</b>
          {me.data?.phoneMasked == null ? null : (
            <span className="me-head__phone">{me.data.phoneMasked}</span>
          )}
        </span>
      </section>

      {points ? <SavingsCard /> : null}

      <section className="logins" aria-labelledby="logins-title">
        <h2 className="card__sectionTitle" id="logins-title">
          {t('profile.logins')}
        </h2>
        <ul className="logins__list">
          {(logins.data?.methods ?? []).map((method) => (
            <li className="logins__item" key={method}>
              <span className="logins__check" aria-hidden="true">
                ✓
              </span>
              {t(METHOD_LABEL[method])}
            </li>
          ))}
        </ul>
        {logins.isSuccess ? <LinkLogins methods={logins.data.methods} /> : null}
      </section>

      <nav className="menu" aria-label={t('profile.menu')}>
        {promoCodesOff ? null : (
          <MenuLink to="/promo-codes" icon="🏷" label={t('promoCodes.title')} />
        )}
        <MenuLink to="/scan?manual=1" icon="🎟" label={t('profile.promo')} />
        <MenuLink to="/messages" icon="💬" label={t('profile.messages')} count={unread} />
        {hasOrders ? (
          <MenuLink to="/orders" icon="🧾" label={t('profile.orders')} count={activeOrders} />
        ) : null}
        <MenuLink to="/gifts" icon="🎁" label={t('profile.gifts')} count={gifts} />
        <MenuLink to="/history" icon="🕘" label={t('profile.history')} />
        <OtherPhone methods={logins.data?.methods} />
        <MenuLink to="/messages" icon="❔" label={t('profile.feedback')} />
      </nav>

      <ProfileCard />

      <section className="profile-look" aria-labelledby="look-title">
        <h2 className="card__sectionTitle" id="look-title">
          {t('profile.look')}
        </h2>
        <div className="profile-look__row">
          <CardLanguage />
          <ThemeToggle />
        </div>
        <div className="card__look">
          <span aria-hidden="true">{t('app.skin.title')}</span>
          <SkinPicker />
        </div>
      </section>

      <InstallCard />
      <NotifyCard points={points} />
      <PointsNotices points={points} />
      <SurveyNotices />

      <details className="about">
        <summary className="about__title">{t('profile.about')}</summary>
        <p className="about__text">{t('profile.aboutText')}</p>
        {build === null ? null : (
          <p className="about__text" data-numeric="">
            {t('profile.build').replace('{n}', String(build))}
          </p>
        )}
      </details>

      <button
        className="card__signout"
        type="button"
        onClick={() => {
          forgetSelectedVenue()
          // Устройство отвязываем, пока сессия жива: иначе следующий хозяин получал бы чужое.
          void Promise.all([
            releaseNativeDevice(session.authPost),
            releaseWebPush(session.authPost),
          ]).finally(session.signOut)
        }}
      >
        {t('card.signOut')}
      </button>
    </main>
  )
}
