import type { ReactElement } from 'react'

/**
 * Значки приложения в одном месте: вкладки нижнего меню, шапка главной, плитки.
 * Линия 2 px, currentColor — цвет задаёт место, где значок стоит.
 */
const svg = { viewBox: '0 0 24 24', 'aria-hidden': true, className: 'icon' } as const
const line = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const

export function HomeIcon(): ReactElement {
  return (
    <svg {...svg}>
      <path {...line} d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z" />
    </svg>
  )
}

export function SearchIcon(): ReactElement {
  return (
    <svg {...svg}>
      <circle {...line} cx="11" cy="11" r="6.5" />
      <path {...line} d="m16 16 4 4" />
    </svg>
  )
}

export function CardsIcon(): ReactElement {
  return (
    <svg {...svg}>
      <rect {...line} x="3" y="6" width="15" height="11" rx="2.5" />
      <path {...line} d="M7 3.5h11.5A2.5 2.5 0 0 1 21 6v8.5" />
      <path {...line} d="M6.5 13.5h4" />
    </svg>
  )
}

export function FriendsIcon(): ReactElement {
  return (
    <svg {...svg}>
      <circle {...line} cx="9" cy="8.5" r="3.5" />
      <path {...line} d="M3 19.5a6 6 0 0 1 12 0" />
      <path {...line} d="M16 5.5a3.5 3.5 0 0 1 0 6.5M18 14a6 6 0 0 1 3 5.5" />
    </svg>
  )
}

export function PersonIcon(): ReactElement {
  return (
    <svg {...svg}>
      <circle {...line} cx="12" cy="8.5" r="4" />
      <path {...line} d="M4.5 20a7.5 7.5 0 0 1 15 0" />
    </svg>
  )
}

/** Колокольчик «Уведомления» в шапке главной. */
export function BellIcon(): ReactElement {
  return (
    <svg {...svg}>
      <path {...line} d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0" />
    </svg>
  )
}

/** Рамка сканера: шапка главной и плитка «Сканер». */
export function ScanIcon(): ReactElement {
  return (
    <svg {...svg}>
      <path
        {...line}
        d="M4 8.5V6a2 2 0 0 1 2-2h2.5M15.5 4H18a2 2 0 0 1 2 2v2.5M20 15.5V18a2 2 0 0 1-2 2h-2.5M8.5 20H6a2 2 0 0 1-2-2v-2.5M4 12h16"
      />
    </svg>
  )
}

export function QrIcon(): ReactElement {
  return (
    <svg {...svg}>
      <path
        {...line}
        d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 19v1"
      />
    </svg>
  )
}

export function PinIcon(): ReactElement {
  return (
    <svg {...svg}>
      <path {...line} d="M12 21c-4-4.5-6.5-7.8-6.5-11a6.5 6.5 0 0 1 13 0c0 3.2-2.5 6.5-6.5 11z" />
      <circle {...line} cx="12" cy="10" r="2.3" />
    </svg>
  )
}

export function TagIcon(): ReactElement {
  return (
    <svg {...svg}>
      <path {...line} d="M4 4h7.5l8.5 8.5-7.5 7.5L4 11.5z" />
      <path {...line} d="M8.2 8.2h.01" />
    </svg>
  )
}
