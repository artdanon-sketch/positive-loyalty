import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

/** Пустой экран: что здесь появится и куда пойти, чтобы появилось. */
export function EmptyState({
  title,
  text,
  action,
}: {
  title: string
  text: string
  action?: { to: string; label: string }
}): ReactElement {
  return (
    <section className="card__state">
      <h2 className="card__stateTitle">{title}</h2>
      <p className="card__stateHint">{text}</p>
      {action === undefined ? null : (
        <Link className="row-button" to={action.to}>
          {action.label}
        </Link>
      )}
    </section>
  )
}
