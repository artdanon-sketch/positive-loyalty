import { useMemo } from 'react'
import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useT } from '../../../shared/i18n/i18n-context'
import { BellIcon, ScanIcon } from '../../../shared/icons'
import { freshCount } from '../../../shared/notifications/bell-seen'
import { useUnreadMessages } from '../../messages/hooks'
import { useGuestNews } from '../hooks'

/**
 * Сканер и колокольчик. Колокольчик считает новости, вышедшие после последнего открытия
 * «Уведомлений» (bell-seen.ts), и непрочитанные сообщения заведений.
 */
export function HeadButtons(): ReactElement {
  const t = useT()
  const items = useGuestNews().data?.items
  const messages = useUnreadMessages()
  const fresh = useMemo(() => freshCount(items ?? []), [items]) + messages

  return (
    <div className="card__headSide">
      <Link className="head-button" to="/scan" aria-label={t('scan.open')}>
        <ScanIcon />
      </Link>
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
    </div>
  )
}
