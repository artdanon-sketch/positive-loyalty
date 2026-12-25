import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n'

/** «Загрузка» или отказ с повтором — пока данных нет. */
export function QueryState({
  query,
}: {
  query: Pick<UseQueryResult<unknown, Error>, 'error' | 'refetch'>
}): ReactElement {
  const t = useT()

  return query.error === null ? (
    <div className="state" role="status">
      <p className="state__title">{t('common.loading')}</p>
    </div>
  ) : (
    <div className="state state--error" role="alert">
      <p className="state__title">{t('common.error.title')}</p>
      <p className="state__hint">{query.error.message}</p>
      <button
        className="button button--primary"
        type="button"
        onClick={() => {
          void query.refetch()
        }}
      >
        {t('common.retry')}
      </button>
    </div>
  )
}
