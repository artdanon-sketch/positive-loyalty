import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n'

/**
 * Цифры на экране планшета. Системная клавиатура закрывает половину кассы и прячет
 * гостя; своя всегда на месте, и попасть в неё можно не глядя.
 *
 * Меняет строку, а не нажимает за человека: поле рядом остаётся настоящим, с обычной
 * клавиатуры в него печатают так же.
 */
const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const

export function Keypad({
  value,
  onChange,
  extra,
}: {
  value: string
  onChange: (next: string) => void
  /** Что слева от нуля: «+» для телефона, «.» для суммы. */
  extra: '+' | '.'
}): ReactElement {
  const t = useT()

  const key = (label: string, next: string, name = label): ReactElement => (
    <button
      key={label}
      className="keypad__key"
      type="button"
      aria-label={name}
      onClick={() => {
        onChange(next)
      }}
    >
      {label}
    </button>
  )

  return (
    <div className="keypad">
      {DIGITS.map((digit) => key(digit, value + digit))}
      {key(extra, value + extra)}
      {key('0', `${value}0`)}
      {key('←', value.slice(0, -1), t('tablet.erase'))}
    </div>
  )
}
