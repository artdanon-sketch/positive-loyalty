import type { ReactElement, ReactNode } from 'react'

/** Выбор крупными кнопками: видно все варианты сразу, попасть пальцем легко. */
export function Pick<T extends string>({
  label,
  hint,
  options,
  isOn,
  onPick,
}: {
  label: string
  hint?: ReactNode
  options: ReadonlyArray<{ readonly value: T; readonly label: string }>
  isOn: (value: T) => boolean
  onPick: (value: T) => void
}): ReactElement {
  return (
    <fieldset className="field survey-pick">
      <legend className="field__label">{label}</legend>
      <div className="choice special-choice">
        {options.map((option) => (
          <button
            key={option.value}
            className={isOn(option.value) ? 'choice__option choice__option--on' : 'choice__option'}
            type="button"
            aria-pressed={isOn(option.value)}
            onClick={() => {
              onPick(option.value)
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
      {hint === undefined ? null : <p className="field__hint">{hint}</p>}
    </fieldset>
  )
}

export function Chip({
  isOn,
  onClick,
  children,
}: {
  isOn: boolean
  onClick: () => void
  children: ReactNode
}): ReactElement {
  return (
    <button
      className={isOn ? 'chip chip--good filter-chip' : 'chip chip--neutral filter-chip'}
      type="button"
      aria-pressed={isOn}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

const PATHS = {
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  down: 'm6 9 6 6 6-6',
  next: 'm9 6 6 6-6 6',
  check: 'm5 12.5 4.5 4.5L19 7.5',
} as const

export function Glyph({ name }: { name: keyof typeof PATHS }): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      width="17"
      height="17"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}

/** День и час. */
export function Moment({
  id,
  label,
  hint,
  value,
  onChange,
}: {
  id: string
  label: string
  hint?: string
  value: string
  onChange: (value: string) => void
}): ReactElement {
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <input
        className="field__input"
        id={id}
        type="datetime-local"
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      />
      {hint === undefined ? null : <p className="field__hint">{hint}</p>}
    </div>
  )
}
