import type { ReactElement } from 'react'

/**
 * Иконки левого меню. Свои, в коде, без библиотеки иконок: восемь контуров
 * не стоят зависимости в бандле (CLAUDE.md, «что делать нельзя»).
 *
 * Иконка всегда рядом с подписью и для чтения с экрана скрыта: название пункта
 * — это подпись, а не картинка. Цвет — от текста, поэтому тема и подсветка
 * текущего раздела работают без отдельных правил.
 */

export type NavIconName =
  | 'overview'
  | 'guests'
  | 'reviews'
  | 'offers'
  | 'reports'
  | 'partners'
  | 'venue'
  | 'pos'
  | 'more'
  | 'help'
  | 'phone'

const PATHS: Readonly<Record<NavIconName, string>> = {
  overview: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z',
  guests:
    'M9 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM3 20c0-3.6 2.6-6 6-6s6 2.4 6 6M15.5 5.3a3.5 3.5 0 0 1 0 6.4M17.5 14.5c2.2.8 3.5 2.9 3.5 5.5',
  reviews: 'M4 5.5h16v11h-9l-4 3.5v-3.5H4z',
  offers:
    'M4 9.5h16v4H4zM5.5 13.5v7h13v-7M12 9.5v11M12 9.5c-3 0-5-1-5-3s3.5-3 5 3c1.5-6 5-5 5-3s-2 3-5 3',
  reports: 'M5 20v-7M12 20V5M19 20V10',
  partners:
    'M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  venue: 'M4 9.5 5.5 4h13L20 9.5zM5.5 9.5V20h13V9.5M10 20v-5.5h4V20',
  pos: 'M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16M4 12h16',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1.9-1.1 1.8M12 16.8v.2',
  phone:
    'M8 3h8a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 16 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3ZM11 18h2',
  more: 'M4.6 12a.9.9 0 1 0 1.8 0a.9.9 0 1 0-1.8 0M11.1 12a.9.9 0 1 0 1.8 0a.9.9 0 1 0-1.8 0M17.6 12a.9.9 0 1 0 1.8 0a.9.9 0 1 0-1.8 0',
}

export function NavIcon({ name }: { name: NavIconName }): ReactElement {
  return (
    <svg
      className="app-nav__icon"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
