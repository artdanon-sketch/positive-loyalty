import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useT } from '../../../shared/i18n/i18n-context'
import { freshCount } from '../../../shared/notifications/bell-seen'
import { useGuestNews, useMe } from '../hooks'
import { nameInitial } from '../venue-tone'

/**
 * Шапка главной (вид A+C): аватар и приветствие по имени, колокольчик и сканер.
 *
 * Как в приложениях, к которым гость привык (UDS, владелец 16.12.2026): слева «кто я»,
 * справа «что нового» и «навести камеру». Язык и тема уехали в «Профиль → Оформление»:
 * меняют их раз в жизни, а колокольчик и сканер нужны каждый день.
 *
 * Имени нет — вместо приветствия марка POSitive: «Сабайди, гость» звучит как анкета.
 * Колокольчик считает новости, вышедшие после последнего открытия «Уведомлений» (bell-seen.ts).
 */
export function CardHeader(): ReactElement {
  const t = useT()
  const me = useMe()
  const news = useGuestNews()
  const name = me.data?.displayName?.trim() ?? ''
  const fresh = freshCount(news.data?.items ?? [])

  return (
    <header className="card__head">
      <Link className="card__who" to="/profile" aria-label={t('card.profileOpen')}>
        <span className="card__avatar" aria-hidden="true">
          {name === '' ? <PersonGlyph /> : nameInitial(name)}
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
      <div className="card__headSide">
        <Link
          className="head-button"
          to="/notifications"
          aria-label={
            fresh > 0
              ? t('notifications.openCount').replace('{n}', String(fresh))
              : t('notifications.open')
          }
        >
          <BellGlyph />
          {fresh > 0 ? (
            <span className="head-button__badge" aria-hidden="true" data-numeric="">
              {fresh > 9 ? '9+' : fresh}
            </span>
          ) : null}
        </Link>
        <Link className="head-button" to="/scan" aria-label={t('scan.open')}>
          <ScanGlyph />
        </Link>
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

function BellGlyph(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function ScanGlyph(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M4 8.5V6a2 2 0 0 1 2-2h2.5M15.5 4H18a2 2 0 0 1 2 2v2.5M20 15.5V18a2 2 0 0 1-2 2h-2.5M8.5 20H6a2 2 0 0 1-2-2v-2.5M4 12h16"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  )
}
