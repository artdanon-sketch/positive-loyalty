import type { ReactElement } from 'react'
import { NavLink } from 'react-router-dom'

import type { TranslationKey } from '../../shared/i18n/dictionaries'
import { useT } from '../../shared/i18n/i18n-context'
import { CardsIcon, FriendsIcon, HomeIcon, PersonIcon, SearchIcon } from '../../shared/icons'

/**
 * Нижнее меню — пять вкладок, как у приложений лояльности, к которым гость привык
 * (владелец 16.12.2026: «тот же набор функций, как в примерах», UDS). Порядок:
 * Главная · Заведения · Мои карты · Друзья · Профиль.
 *
 * ПОСЕРЕДИНЕ — «Мои карты», а не QR. Код показывают с главной: кнопка там под
 * пальцем и открывается листом. Вкладка-QR вела бы на экран без баллов, а у
 * стойки гость смотрит на оба.
 *
 * NavLink сам ставит aria-current="page" — читалка экрана называет вкладку текущей.
 */
const TABS: readonly { to: string; label: TranslationKey; icon: () => ReactElement; end?: true }[] =
  [
    { to: '/', label: 'nav.home', icon: HomeIcon, end: true },
    { to: '/venues', label: 'nav.venues', icon: SearchIcon },
    { to: '/cards', label: 'nav.cards', icon: CardsIcon },
    { to: '/friends', label: 'nav.friends', icon: FriendsIcon },
    { to: '/profile', label: 'nav.profile', icon: PersonIcon },
  ]

export function BottomNav(): ReactElement {
  const t = useT()

  return (
    <nav className="tabbar" aria-label={t('nav.title')}>
      {TABS.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          replace
          className={({ isActive }) => `tabbar__tab${isActive ? ' tabbar__tab--on' : ''}`}
        >
          <Icon />
          <span className="tabbar__label">{t(label)}</span>
        </NavLink>
      ))}
    </nav>
  )
}
