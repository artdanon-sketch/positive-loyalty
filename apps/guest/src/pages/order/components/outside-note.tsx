import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n/i18n-context'

/**
 * Страница оплаты открывается отдельным окном: банк во фрейме себя не покажет. Полоска говорит,
 * куда делась оплата, и открывает её ещё раз — браузер мог не дать окно без нажатия.
 */
export function OutsideNote({
  kind,
  onOpen,
  onClose,
}: {
  kind: 'pay' | 'link'
  onOpen: () => void
  onClose: () => void
}): ReactElement {
  const t = useT()

  return (
    <div className="order-screen__note" role="status">
      <p>{t(kind === 'pay' ? 'orderScreen.pay.text' : 'orderScreen.link.text')}</p>
      <button className="order-screen__note-open" type="button" onClick={onOpen}>
        {t(kind === 'pay' ? 'orderScreen.pay.open' : 'orderScreen.link.open')}
      </button>
      <button
        className="order-screen__note-close"
        type="button"
        aria-label={t('orderScreen.note.close')}
        onClick={onClose}
      >
        ×
      </button>
    </div>
  )
}
