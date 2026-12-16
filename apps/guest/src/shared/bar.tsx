import type { ReactElement } from 'react'

/** Полоска «сколько пройдено». Доля — 0…1, лишнее обрезается. */
export function Bar({
  label,
  share,
  done = false,
}: {
  label: string
  share: number
  /** Уже хватает — зелёная. */
  done?: boolean
}): ReactElement {
  const percent = Math.round(Math.min(1, Math.max(0, share)) * 100)

  return (
    <span
      className={done ? 'bar bar--done' : 'bar'}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <span className="bar__fill" style={{ inlineSize: `${String(percent)}%` }} />
    </span>
  )
}
