import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n/i18n-context'
import { ThemeToggle } from '../../../shared/theme/theme-toggle'
import { useMe } from '../hooks'
import { nameInitial } from '../venue-tone'
import { CardLanguage } from './card-language'

/**
 * Шапка карты (вид A+C): приветствие по имени, язык, тема, аватар.
 *
 * Имени нет — вместо приветствия марка POSitive: «Сабайди, гость» звучит как
 * анкета. Аватар ведёт в «О себе» — там имя и язык.
 *
 * Скин и «Выйти» уехали в низ карты: на 390 px рядом с языком и темой им
 * места нет, а нужны они реже, чем раз в месяц.
 */
export function CardHeader(): ReactElement {
  const t = useT()
  const me = useMe()
  const name = me.data?.displayName?.trim() ?? ''

  return (
    <header className="card__head">
      {name === '' ? (
        <div className="card__brand">
          <span className="card__mark" aria-hidden="true" />
          <span className="card__brandName">{t('card.brand')}</span>
        </div>
      ) : (
        <p className="card__hello">
          <span className="card__helloWord">{t('card.hello')}</span>
          <b className="card__helloName">{name}</b>
        </p>
      )}
      <div className="card__headSide">
        <CardLanguage />
        <ThemeToggle />
        <a className="card__avatar" href="#profile" aria-label={t('card.profileOpen')}>
          {name === '' ? <PersonGlyph /> : nameInitial(name)}
        </a>
      </div>
    </header>
  )
}

function PersonGlyph(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="8.5" r="4" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M4.5 20a7.5 7.5 0 0 1 15 0" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  )
}
