import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n'

/** «1–20 из 126» и две кнопки. */
export function Pager({
  offset,
  size,
  shown,
  total,
  onOffset,
}: {
  offset: number
  /** Гостей на странице — и сколько их пришло на этой. */
  size: number
  shown: number
  total: number
  onOffset: (next: number) => void
}): ReactElement {
  const t = useT()

  return (
    <nav className="pager" aria-label={t('common.pager.label')}>
      <button
        className="button"
        type="button"
        disabled={offset === 0}
        onClick={() => {
          onOffset(Math.max(0, offset - size))
        }}
      >
        {t('common.pager.prev')}
      </button>
      <span className="pager__info">
        {offset + 1}–{offset + shown} {t('common.pager.of')} {total}
      </span>
      <button
        className="button"
        type="button"
        disabled={offset + shown >= total}
        onClick={() => {
          onOffset(offset + size)
        }}
      >
        {t('common.pager.next')}
      </button>
    </nav>
  )
}
