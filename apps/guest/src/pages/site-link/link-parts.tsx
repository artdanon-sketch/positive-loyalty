import type { ReactElement } from 'react'
import type { SiteLinkPeek } from '@positive/contracts'
import { Link } from 'react-router-dom'

import { useT } from '../../shared/i18n/i18n-context'
import { LanguageSwitch } from '../../shared/i18n/language-switch'

/** Чей заказ: заведения сайта и откуда запрос. Ни корзины, ни суммы — их видит и чужой отсканировавший. */
export function LinkHead({ peek }: { peek: SiteLinkPeek | undefined }): ReactElement {
  const t = useT()
  return (
    <div className="link__who">
      <span className="link__whoIcon" aria-hidden="true">
        🛵
      </span>
      <span className="link__whoText">
        <b>
          {peek === undefined
            ? '…'
            : t('link.who.title').replace('{venues}', peek.venues.join(' + '))}
        </b>
        <small>
          {peek === undefined ? '' : t(peek.device === 'pc' ? 'link.who.pc' : 'link.who.phone')}
        </small>
      </span>
    </div>
  )
}

export type OverKind = 'gone' | 'taken'

/** Код больше не работает или к заказу уже подключена карта — объяснить и отпустить. */
export function LinkOver({
  kind,
  inside = false,
}: {
  kind: OverKind
  inside?: boolean
}): ReactElement {
  const t = useT()
  return (
    <main className="gate link">
      <div className="link__body link__body--center">
        <div
          className={`link__badge link__badge--${kind === 'gone' ? 'gone' : 'lock'}`}
          aria-hidden="true"
        >
          {kind === 'gone' ? '⌛' : '🔒'}
        </div>
        <h1 className="link__title">
          {t(kind === 'gone' ? 'link.gone.title' : 'link.taken.title')}
        </h1>
        <p className="link__sub">{t(kind === 'gone' ? 'link.gone.text' : 'link.taken.text')}</p>
        {inside ? (
          <Link className="gate__way link__wide" to="/" replace>
            {t('link.openCard')}
          </Link>
        ) : null}
      </div>
      <footer className="gate__foot">
        <LanguageSwitch />
      </footer>
    </main>
  )
}
