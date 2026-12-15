import type { ReactElement } from 'react'
import type { GuestLoginMethod } from '@positive/contracts'
import { Link } from 'react-router-dom'

import type { TranslationKey } from '../../shared/i18n/dictionaries'
import { useT } from '../../shared/i18n/i18n-context'
import { ScreenHead } from '../../shared/navigation/screen-head'
import { useSession } from '../../shared/session/session-context'
import { SkinPicker, ThemeToggle } from '../../shared/theme/theme-toggle'
import { installedBuild } from '../../shared/update/app-update'
import { CardLanguage } from '../card/components/card-language'
import { InstallCard } from '../card/components/install-card'
import { NotifyCard } from '../card/components/notify-card'
import { ProfileCard } from '../card/components/profile-card'
import { forgetSelectedVenue, useLogins, useMe, useWallet } from '../card/hooks'
import { nameInitial } from '../card/venue-tone'
import { SavingsCard } from './savings-card'

/**
 * «Профиль» — всё о себе и всё, что нужно реже, чем раз в визит (у UDS — пятая вкладка).
 *
 * Сверху — кто я и сколько сэкономил, ниже способы входа и меню строками:
 * промокод, сообщения, заказы, подарки, история, обратная связь. Внизу — «О себе»
 * (имя, язык), оформление, установка, уведомления и выход.
 *
 * «МОИ ЗАКАЗЫ» — СТРОКОЙ «СКОРО». Историю заказов со статусами делает отдельная
 * задача (шаги 2–4 «Заказать из приложения»); строка держит место, чтобы гость
 * знал, где её искать, и не вела в пустой экран.
 *
 * «Мой город» и баннеры UDS не повторяем: все заведения POSitive на Пхукете,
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
  const name = me.data?.displayName?.trim() ?? ''
  const gifts = wallet.data?.vouchers.length ?? 0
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

      <SavingsCard />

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
      </section>

      <nav className="menu" aria-label={t('profile.menu')}>
        <MenuLink to="/scan?manual=1" icon="🎟" label={t('profile.promo')} />
        <MenuLink to="/messages" icon="💬" label={t('profile.messages')} />
        <MenuLink to={null} icon="🧾" label={t('profile.orders')} soon={t('profile.soon')} />
        <MenuLink to="/gifts" icon="🎁" label={t('profile.gifts')} count={gifts} />
        <MenuLink to="/history" icon="🕘" label={t('profile.history')} />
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
      <NotifyCard />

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
          session.signOut()
        }}
      >
        {t('card.signOut')}
      </button>
    </main>
  )
}

/**
 * Строка меню профиля. `to: null` — раздел ещё не готов («Мои заказы»): строка видна,
 * но не ведёт в пустой экран, справа — пометка `soon`.
 */
function MenuLink({
  to,
  icon,
  label,
  count = 0,
  soon,
}: {
  to: string | null
  icon: string
  label: string
  count?: number
  soon?: string
}): ReactElement {
  const body = (
    <>
      <span className="menu__icon" aria-hidden="true">
        {icon}
      </span>
      <span className="menu__label">{label}</span>
      {count > 0 ? (
        <span className="menu__badge" data-numeric="">
          {count}
        </span>
      ) : null}
      {soon === undefined ? null : <span className="menu__soon">{soon}</span>}
    </>
  )

  return to === null ? (
    <div className="menu__row menu__row--off" aria-disabled="true">
      {body}
    </div>
  ) : (
    <Link className="menu__row" to={to}>
      {body}
      <span className="menu__chevron" aria-hidden="true">
        ›
      </span>
    </Link>
  )
}
