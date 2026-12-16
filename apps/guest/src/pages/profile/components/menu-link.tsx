import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

/** Строка меню профиля: раздел и, если есть, сколько в нём ждёт. */
export function MenuLink({
  to,
  icon,
  label,
  count = 0,
}: {
  to: string
  icon: string
  label: string
  count?: number
}): ReactElement {
  return (
    <Link className="menu__row" to={to}>
      <span className="menu__icon" aria-hidden="true">
        {icon}
      </span>
      <span className="menu__label">{label}</span>
      {count > 0 ? (
        <span className="menu__badge" data-numeric="">
          {count}
        </span>
      ) : null}
      <span className="menu__chevron" aria-hidden="true">
        ›
      </span>
    </Link>
  )
}
