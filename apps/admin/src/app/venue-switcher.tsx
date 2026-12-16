import type { OwnerVenue } from '@positive/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import type { ReactElement } from 'react'

import { useAuth } from '../shared/auth/auth-context'
import { useT } from '../shared/i18n'

/**
 * Переключатель заведения владельца сети (16.12.2026, «один вход — три заведения»).
 *
 * Список решает сервер: заведения того же человека, подтверждённые билетом POSitive.
 * Одно заведение — переключать нечего, и места он не занимает. Не загрузился — тоже
 * молчит: бэк-офис работает и без него, а ошибка над меню пугала бы зря.
 */
export function VenueSwitcher(): ReactElement | null {
  const t = useT()
  const { authFetch, switchVenue } = useAuth()
  const venues = useQuery({
    queryKey: ['owner-venues'],
    queryFn: () => authFetch<OwnerVenue[]>('/auth/staff/venues'),
  })
  const change = useMutation({ mutationFn: switchVenue })

  const list = venues.data ?? []
  if (list.length < 2) {
    return null
  }

  const current = list.find((venue) => venue.current)?.tenantId ?? ''

  return (
    <div className="venue-switcher">
      <select
        className="field__input"
        aria-label={t('venues.label')}
        // Пока идёт переход, показываем выбранное: иначе список «отпрыгивает» назад.
        value={change.isPending ? change.variables : current}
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
      {change.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {t('venues.error')}
        </p>
      ) : null}
    </div>
  )
}
