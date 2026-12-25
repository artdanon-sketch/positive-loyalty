import type { ReactElement } from 'react'

const FACES = 4

/** Две буквы вместо фотографии: «Somchai Preecha» → «SP». Без имени — точка. */
const initials = (name: string | null): string => {
  const words = (name ?? '').split(/\s+/).filter((word) => word !== '')
  const letters = words.slice(0, 2).map((word) => Array.from(word)[0] ?? '')

  return letters.length === 0 ? '·' : letters.join('').toUpperCase()
}

/** Цвет держится за гостем, а не за местом в списке: тот же гость — тот же кружок. */
const faceOf = (id: string): number =>
  (Array.from(id).reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % FACES) + 1

/** Кружок с буквами. Имя всегда рядом текстом, поэтому от диктора скрыт. */
export function Face({
  id,
  name,
  size = 'md',
}: {
  id: string
  name: string | null
  size?: 'md' | 'lg'
}): ReactElement {
  return (
    <span className={`face face--${String(faceOf(id))} face--${size}`} aria-hidden="true">
      {initials(name)}
    </span>
  )
}
