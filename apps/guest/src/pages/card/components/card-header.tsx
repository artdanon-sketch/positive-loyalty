import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useT } from '../../../shared/i18n/i18n-context'
import { PersonIcon } from '../../../shared/icons'
import { useMe } from '../hooks'
import { nameInitial } from '../venue-tone'
import { HeadButtons } from './head-buttons'

/**
 * Шапка главной, пока заведения нет: аватар и приветствие по имени, колокольчик и сканер.
 * Есть заведение — на этом месте его лицо (venue-top.tsx).
 *
 * Имени нет — вместо приветствия марка POSitive: «Сабайди, гость» звучит как анкета.
 */
export function CardHeader(): ReactElement {
  const t = useT()
  const me = useMe()
  const name = me.data?.displayName?.trim() ?? ''

  return (
    <header className="card__head">
      <Link className="card__who" to="/profile" aria-label={t('card.profileOpen')}>
        <span className="card__avatar" aria-hidden="true">
          {name === '' ? <PersonIcon /> : nameInitial(name)}
        </span>
        {name === '' ? (
          <span className="card__brand">
            <span className="card__mark" aria-hidden="true" />
            <span className="card__brandName">{t('card.brand')}</span>
          </span>
        ) : (
          <span className="card__hello">
            <span className="card__helloWord">{t('card.hello')}</span>
            <b className="card__helloName">{name}</b>
          </span>
        )}
      </Link>
      <HeadButtons />
    </header>
  )
}
