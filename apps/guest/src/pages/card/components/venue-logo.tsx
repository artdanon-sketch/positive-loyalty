import type { ReactElement } from 'react'

import { nameInitial, toneStyle, venueTone } from '../venue-tone'

/**
 * Логотип-буква заведения в его тоне (вид A+C): строки истории, «Начислили», «Друзья»,
 * «Новые заведения». Один рисунок — гость узнаёт заведение на любом экране.
 */
export function VenueLogo({
  tenantId,
  name,
  size = 'md',
}: {
  tenantId: string
  name: string
  size?: 'sm' | 'md' | 'lg'
}): ReactElement {
  return (
    <span
      className={`venue-logo venue-logo--${size}`}
      style={toneStyle(venueTone(tenantId))}
      aria-hidden="true"
    >
      {nameInitial(name)}
    </span>
  )
}
