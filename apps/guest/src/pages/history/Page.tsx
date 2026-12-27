import { useState } from 'react'
import type { ReactElement } from 'react'
import type { GuestHistoryGroup } from '@positive/contracts'
import { GUEST_HISTORY_PAGE } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n/dictionaries'
import { useT } from '../../shared/i18n/i18n-context'
import { ScreenHead } from '../../shared/navigation/screen-head'
import type { HistoryFilter } from '../card/card-api'
import { useWallet } from '../card/hooks'
import { hasPoints } from '../../shared/venue/visits'
import { HistoryChunk } from './components/history-chunk'

/**
 * «История операций» — все начисления и списания, по дням. docs/02, раздел 2.11.
 *
 * Как у UDS (владелец 16.12.2026): выбор заведения сверху, фильтр «Награды · Покупки ·
 * Сгорели», записи по дням. Фильтрует сервер (`group`), а не экран: иначе страница из
 * двадцати записей приходила бы пустой при «есть ещё».
 *
 * «Показать ещё» дописывает страницы вниз, а не листает: гость ищет «куда делись
 * баллы» прокруткой, и прыжок наверх на каждой странице сбивает.
 */
const GROUPS: readonly { value: GuestHistoryGroup | null; label: TranslationKey }[] = [
  { value: null, label: 'history.filter.all' },
  { value: 'REWARDS', label: 'history.filter.rewards' },
  { value: 'PURCHASES', label: 'history.filter.purchases' },
  { value: 'EXPIRED', label: 'history.filter.expired' },
]

export function Page(): ReactElement {
  const t = useT()
  const wallet = useWallet()
  const [tenantId, setTenantId] = useState('')
  const [group, setGroup] = useState<GuestHistoryGroup | null>(null)
  const [pages, setPages] = useState(1)
  const filter: HistoryFilter = {
    ...(tenantId === '' ? {} : { tenantId }),
    ...(group === null ? {} : { group }),
  }

  return (
    <main className="card screen">
      <ScreenHead title={t('history.title')} back />

      <label className="field">
        <span className="field__label">{t('history.filter.venue')}</span>
        <select
          className="field__input"
          value={tenantId}
          onChange={(event) => {
            setTenantId(event.target.value)
            setPages(1)
          }}
        >
          <option value="">{t('history.filter.allVenues')}</option>
          {(wallet.data?.memberships ?? []).filter(hasPoints).map((m) => (
            <option key={m.tenantId} value={m.tenantId}>
              {m.brandName}
            </option>
          ))}
        </select>
      </label>

      <div className="chips" role="group" aria-label={t('history.filter.title')}>
        {GROUPS.map(({ value, label }) => (
          <button
            key={label}
            className="chip"
            type="button"
            aria-pressed={group === value}
            onClick={() => {
              setGroup(value)
              setPages(1)
            }}
          >
            {t(label)}
          </button>
        ))}
      </div>

      <div className="ops">
        {Array.from({ length: pages }, (_, index) => (
          <HistoryChunk
            key={`${tenantId}-${group ?? ''}-${String(index)}`}
            offset={index * GUEST_HISTORY_PAGE}
            filter={filter}
            last={index === pages - 1}
            onMore={() => {
              setPages(pages + 1)
            }}
          />
        ))}
      </div>
    </main>
  )
}
