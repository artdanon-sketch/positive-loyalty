import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

/**
 * Строка меню профиля. `to: null` — раздел ещё не готов («Мои заказы»): строка видна,
 * но не ведёт в пустой экран, справа — пометка `soon`.
 */
export function MenuLink({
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
