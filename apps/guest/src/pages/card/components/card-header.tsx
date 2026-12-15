import { useMemo } from 'react'
import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useT } from '../../../shared/i18n/i18n-context'
import { BellIcon, PersonIcon, ScanIcon } from '../../../shared/icons'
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
  const items = news.data?.items
  const fresh = useMemo(() => freshCount(items ?? []), [items])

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
      <div className="card__headSide">
        <Link
          className="head-button"
          to="/notifications"
          aria-label={
            fresh > 0
              ? t('notifications.openCount').replace('{n}', String(fresh))
              : t('notifications.title')
          }
        >
          <BellIcon />
          {fresh > 0 ? (
            <span className="head-button__badge" aria-hidden="true" data-numeric="">
              {fresh > 9 ? '9+' : fresh}
            </span>
          ) : null}
        </Link>
        <Link className="head-button" to="/scan" aria-label={t('scan.open')}>
          <ScanIcon />
        </Link>
      </div>
    </header>
  )
}
