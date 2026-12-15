import type { ReactElement } from 'react'
import { NavLink } from 'react-router-dom'

import type { TranslationKey } from '../../shared/i18n/dictionaries'
import { useT } from '../../shared/i18n/i18n-context'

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

const svg = { viewBox: '0 0 24 24', 'aria-hidden': true, className: 'tabbar__icon' } as const
const line = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const

function HomeIcon(): ReactElement {
  return (
    <svg {...svg}>
      <path {...line} d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z" />
    </svg>
  )
}

function SearchIcon(): ReactElement {
  return (
    <svg {...svg}>
      <circle {...line} cx="11" cy="11" r="6.5" />
      <path {...line} d="m16 16 4 4" />
    </svg>
  )
}

function CardsIcon(): ReactElement {
  return (
    <svg {...svg}>
      <rect {...line} x="3" y="6" width="15" height="11" rx="2.5" />
      <path {...line} d="M7 3.5h11.5A2.5 2.5 0 0 1 21 6v8.5" />
      <path {...line} d="M6.5 13.5h4" />
    </svg>
  )
}

function FriendsIcon(): ReactElement {
  return (
    <svg {...svg}>
      <circle {...line} cx="9" cy="8.5" r="3.5" />
      <path {...line} d="M3 19.5a6 6 0 0 1 12 0" />
      <path {...line} d="M16 5.5a3.5 3.5 0 0 1 0 6.5M18 14a6 6 0 0 1 3 5.5" />
    </svg>
  )
}

function PersonIcon(): ReactElement {
  return (
    <svg {...svg}>
      <circle {...line} cx="12" cy="8.5" r="4" />
      <path {...line} d="M4.5 20a7.5 7.5 0 0 1 15 0" />
    </svg>
  )
}
