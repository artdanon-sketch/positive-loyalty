import type { ReactElement } from 'react'
import { useT } from '../../../shared/i18n/i18n-context'
import { useHistory } from '../../card/hooks'
import { OpRow } from '../../card/components/op-row'

/** Записи за друзей — фильтр сервера FRIENDS, последние двадцать. */
export function FriendHistory(): ReactElement {
  const t = useT()
  const history = useHistory(0, { group: 'FRIENDS' })
  const items = history.data?.items ?? []

  if (history.isPending) {
    return (
      <p className="history__hint" role="status">
        {t('history.loading')}
      </p>
    )
  }

  if (items.length === 0) {
    return <p className="history__hint">{t('friends.history.empty')}</p>
  }

  return (
    <ul className="ops__list">
      {items.map((entry) => (
        <OpRow key={entry.id} entry={entry} detail="date" />
      ))}
    </ul>
  )
}
