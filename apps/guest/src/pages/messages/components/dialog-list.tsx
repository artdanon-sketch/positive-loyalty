import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'
import type { WalletMembership } from '@positive/contracts'

import { formatDateTime } from '../../../shared/format/baht'
import { useLocale, useT } from '../../../shared/i18n/i18n-context'
import { useGuestDialogs } from '../hooks'

/**
 * Переписки гостя и заведения, которым он ещё не писал: выбор «кому написать» и список
 * разговоров — одно и то же место.
 */
export function DialogList({
  memberships,
}: {
  memberships: readonly WalletMembership[]
}): ReactElement | null {
  const t = useT()
  const locale = useLocale()
  const dialogs = useGuestDialogs()
  const items = dialogs.data?.items ?? []
  const started = new Set(items.map((item) => item.tenantId))
  const others = memberships.filter((membership) => !started.has(membership.tenantId))

  if (dialogs.isPending || (items.length === 0 && others.length === 0)) {
    return null
  }

  return (
    <section aria-labelledby="dialogs-title">
      <h2 className="card__sectionTitle" id="dialogs-title">
        {t('dialogs.title')}
      </h2>
      <ul className="menu dialog-list">
        {items.map((item) => (
          <li key={item.tenantId}>
            <Link className="menu__row" to={`/messages/${item.tenantId}`}>
              <span className="dialog-list__text">
                <span className="menu__label">{item.venue}</span>
                <span className="dialog-list__last">
                  {item.lastAuthor === 'GUEST' ? `${t('dialogs.you')}: ` : ''}
                  {item.lastText}
                </span>
              </span>
              {item.unread > 0 ? (
                <span
                  className="menu__badge"
                  aria-label={t('dialogs.unread').replace('{n}', String(item.unread))}
                >
                  {item.unread}
                </span>
              ) : (
                <time className="dialog-list__time" dateTime={item.lastMessageAt}>
                  {formatDateTime(item.lastMessageAt, locale)}
                </time>
              )}
            </Link>
          </li>
        ))}
        {others.map((membership) => (
          <li key={membership.tenantId}>
            <Link className="menu__row" to={`/messages/${membership.tenantId}`}>
              <span className="dialog-list__text">
                <span className="menu__label">{membership.brandName}</span>
                <span className="dialog-list__last">{t('dialogs.write')}</span>
              </span>
              <span className="menu__chevron" aria-hidden="true">
                ›
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
