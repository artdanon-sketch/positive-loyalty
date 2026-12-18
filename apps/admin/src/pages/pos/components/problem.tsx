import type { ReactElement, ReactNode } from 'react'

/**
 * Что случилось и что делать — одной карточкой. Кассир читает её при госте, поэтому
 * сначала суть крупно, а ниже действие, а не код ошибки.
 */
export function Problem({
  title,
  tone = 'bad',
  children,
}: {
  title?: string
  /** `calm` — не сбой, а порядок: «баллы здесь начисляет касса». */
  tone?: 'bad' | 'calm'
  children: ReactNode
}): ReactElement {
  return (
    <div
      className={tone === 'calm' ? 'problem problem--calm' : 'problem'}
      role={tone === 'calm' ? 'note' : 'alert'}
    >
      {title === undefined ? null : <b className="problem__title">{title}</b>}
      <span>{children}</span>
    </div>
  )
}
