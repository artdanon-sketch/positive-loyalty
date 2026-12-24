import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n/i18n-context'

/** Сайт не загрузился или не дал показать себя внутри: прежний путь — отдельное окно. */
export function OrderFailed({
  name,
  onOpen,
  onRetry,
}: {
  name: string
  onOpen: () => void
  onRetry: () => void
}): ReactElement {
  const t = useT()

  return (
    <section className="trouble order-screen__failed" role="alert">
      <h2 className="trouble__title">{t('orderScreen.failed.title')}</h2>
      <p className="trouble__text">{t('orderScreen.failed.text').replace('{name}', name)}</p>
      <button className="trouble__action" type="button" onClick={onOpen}>
        {t('orderScreen.failed.open')}
      </button>
      <button className="order-screen__retry" type="button" onClick={onRetry}>
        {t('orderScreen.failed.retry')}
      </button>
    </section>
  )
}
