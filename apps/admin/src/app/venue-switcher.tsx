import type { OwnerVenue } from '@positive/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import type { ReactElement } from 'react'

import { usePosMe } from '../pages/pos/hooks'
import { useAuth } from '../shared/auth/auth-context'
import { useT } from '../shared/i18n'

/**
 * Какое заведение открыто — и переключатель для владельца сети (16.12.2026,
 * «один вход — три заведения»).
 *
 * Список решает сервер: заведения того же человека, подтверждённые билетом POSitive.
 * Одно заведение — переключать нечего, остаётся имя. Менеджеру список даже
 * не запрашивается. Не загрузился — тоже молчит: бэк-офис работает и без него.
 */
export function VenueSwitcher(): ReactElement {
  const { session } = useAuth()
  const me = usePosMe()
  const t = useT()
  const name = me.data?.venue ?? t('app.brand')

  return session?.subject.role === 'OWNER' ? <OwnerVenues name={name} /> : <VenueName name={name} />
}

function VenueName({ name }: { name: string }): ReactElement {
  return (
    <div className="venue">
      <VenueMark name={name} />
      <span className="venue__name">{name}</span>
    </div>
  )
}

function VenueMark({ name }: { name: string }): ReactElement {
  return (
    <span className="venue__mark" aria-hidden="true">
      {name.trim().charAt(0).toUpperCase()}
    </span>
  )
}

function OwnerVenues({ name }: { name: string }): ReactElement {
  const t = useT()
  const { authFetch, session, switchVenue } = useAuth()
  const venues = useQuery({
    queryKey: ['owner-venues'],
    queryFn: () => authFetch<OwnerVenue[]>('/auth/staff/venues'),
  })
  const change = useMutation({ mutationFn: switchVenue })

  const list = venues.data ?? []
  if (list.length < 2) {
    return <VenueName name={list[0]?.brandName ?? name} />
  }

  // Пока идёт переход, показываем выбранное: иначе список «отпрыгивает» назад.
  const current = change.isPending ? change.variables : session?.subject.tenantId
  const shown = list.find((venue) => venue.tenantId === current)?.brandName ?? name

  return (
    <div className="venue venue--choice">
      <VenueMark name={shown} />
      <select
        className="venue__select"
        aria-label={t('venues.label')}
        value={current}
        disabled={change.isPending}
        onChange={(event) => {
          change.mutate(event.target.value)
        }}
      >
        {list.map((venue) => (
          <option key={venue.tenantId} value={venue.tenantId}>
            {venue.brandName}
          </option>
        ))}
      </select>
      <svg className="venue__arrow" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path d="m6 9 6 6 6-6" />
      </svg>
      {change.isError ? (
        <p className="venue__error" role="alert">
          {t('venues.error')}
        </p>
      ) : null}
    </div>
  )
}
