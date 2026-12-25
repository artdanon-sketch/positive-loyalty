import type { ReactElement, ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { NavIcon } from '../../../app/nav-icon'
import type { NavIconName } from '../../../app/nav-icon'
import { isNativeApp } from '../../../shared/config/platform'
import { fill } from '../../../shared/format/fill'
import { formatDate } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import { useNetworkAccess } from '../../../shared/network/use-network'
import { Chevron } from './venue-rows'

/** За сколько дней до конца напоминаем продлить доступ ко всем заведениям. */
const REMIND_DAYS = 5

function LineLink({
  to,
  icon,
  children,
}: {
  to: string
  icon: NavIconName
  children: ReactNode
}): ReactElement {
  return (
    <Link className="line-link" to={to}>
      <NavIcon name={icon} />
      <span>{children}</span>
      <Chevron />
    </Link>
  )
}

export function HowLink(): ReactElement {
  const t = useT()

  return (
    <LineLink to="/how" icon="help">
      {t('how.title')}
    </LineLink>
  )
}

/** Код для телефона выдаёт страница, открытая из POSik: в самом приложении он не нужен. */
export function ConnectAppLink(): ReactElement | null {
  const t = useT()
  const access = useNetworkAccess()

  return isNativeApp() || !access.data?.until ? null : (
    <LineLink to="/connect-app" icon="phone">
      {t('connectApp.link')}
    </LineLink>
  )
}

/** Срок подходит — говорим заранее, а не молча теряем заведения. */
export function NetworkEnds(): ReactElement | null {
  const t = useT()
  const { data, dataUpdatedAt } = useNetworkAccess()

  if (!data?.until || Date.parse(data.until) - dataUpdatedAt > REMIND_DAYS * 86_400_000) {
    return null
  }

  return (
    <p className="profile__hint" role="status">
      {fill(t('venues.ends'), { date: formatDate(data.until) })}
    </p>
  )
}
