import { useState } from 'react'
import type { ReactElement } from 'react'

import { useT } from '../../shared/i18n/i18n-context'

import type { OpenWays } from './open-ways'

/**
 * Чем открыть карту — по ссылке друга, табличке или QR. docs/02, раздел 2.6.1.
 *
 * Владелец 16.12.2026: «мы ведем полноценное приложение для тех, кому нужно приложение…
 * А кому нет, то есть дубль в виде мини-эп в Телеграме. Так что делаем и так, и так».
 * Карта везде одна и та же, поэтому выбираем по удобству, а не по возможностям.
 */
export function OpenChoice({
  ways,
  onBrowser,
}: {
  readonly ways: OpenWays
  readonly onBrowser: () => void
}): ReactElement {
  const t = useT()
  const [appTried, setAppTried] = useState(false)

  return (
    <section className="signin__card open-choice" aria-labelledby="open-choice-title">
      <h1 className="signin__title" id="open-choice-title">
        {t('open.title')}
      </h1>
      <p className="signin__hint">{t('open.hint')}</p>

      {ways.telegramUrl === null ? null : (
        <a className="signin__telegram" href={ways.telegramUrl} rel="noreferrer">
          {t('open.telegram')}
        </a>
      )}

      {ways.android === null ? null : (
        <>
          <a
            className="open-choice__way"
            href={ways.android.openUrl}
            onClick={() => {
              setAppTried(true)
            }}
          >
            {t('open.app')}
          </a>
          {appTried ? (
            <p className="signin__hint" role="status">
              {t('open.appAgain')} <a href={ways.android.apkUrl}>{t('open.appDownload')}</a>
            </p>
          ) : null}
        </>
      )}

      <button className="open-choice__way" type="button" onClick={onBrowser}>
        {t('open.browser')}
      </button>
    </section>
  )
}
