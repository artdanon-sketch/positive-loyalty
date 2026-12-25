import type { GuestFavorite } from '@positive/contracts'
import type { ReactElement } from 'react'

import { useT, useTPlural } from '../../../shared/i18n'

const SHOWN = 5

/** Что гость берёт чаще. Берёт всё по разу — блока нет: любимого ещё не видно. */
export function GuestFavorites({
  favorites,
  venues,
}: {
  favorites: readonly GuestFavorite[]
  /** Имена заведений — когда в списке их несколько. */
  venues?: ReadonlyMap<string, string>
}): ReactElement | null {
  const t = useT()
  const tp = useTPlural()

  return favorites.length === 0 ? null : (
    <section className="guest-favorites" aria-labelledby="guest-favorites-title">
      <h3 className="guest-card__section" id="guest-favorites-title">
        {t('guestCard.favorites')}
      </h3>
      <ol className="favorites">
        {favorites.slice(0, SHOWN).map(({ tenantId, name, times }) => (
          <li key={`${tenantId}:${name}`}>
            <b>{name}</b>{' '}
            <span>
              {[`${String(times)} ${tp('guestCard.times', times)}`, venues?.get(tenantId)]
                .filter(Boolean)
                .join(', ')}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
