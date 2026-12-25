import type { ReactElement, ReactNode } from 'react'

/** Буква заведения. Имя всегда рядом текстом, поэтому от диктора скрыта. */
export function VenueMark({
  name,
  soft = false,
}: {
  /** null — все заведения сразу. */
  name: string | null
  soft?: boolean
}): ReactElement {
  return (
    <span className={soft ? 'venue__mark venue__mark--soft' : 'venue__mark'} aria-hidden="true">
      {name === null ? <AllGlyph /> : name.trim().charAt(0).toUpperCase()}
    </span>
  )
}

function AllGlyph(): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      width="19"
      height="19"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    >
      <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />
    </svg>
  )
}

/** Строка выбора заведения в листе: отмеченная — с галочкой и для диктора. */
export function VenuePick({
  name,
  title,
  hint,
  isOn,
  disabled = false,
  onPick,
}: {
  name: string | null
  title: string
  hint: ReactNode
  isOn: boolean
  disabled?: boolean
  onPick: () => void
}): ReactElement {
  return (
    <li>
      <button
        className={isOn ? 'pick__item pick__item--on' : 'pick__item'}
        type="button"
        aria-pressed={isOn}
        disabled={disabled}
        onClick={onPick}
      >
        <VenueMark name={name} soft={!isOn} />
        <span className="pick__text">
          <b>{title}</b>
          {hint === null ? null : <span>{hint}</span>}
        </span>
        {isOn ? (
          <svg
            className="pick__check"
            viewBox="0 0 24 24"
            width="20"
            height="20"
            aria-hidden="true"
          >
            <path d="m5 12.5 4.5 4.5L19 7.5" />
          </svg>
        ) : null}
      </button>
    </li>
  )
}
