import { useState } from 'react'
import type { ReactElement } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ADMIN_DIALOGS_PAGE } from '@positive/contracts'
import type { AdminDialogItem, AdminDialogsFilter } from '@positive/contracts'

import { fill } from '../../../shared/format/fill'
import { formatDateTime } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { KIND_LABELS } from '../dialog-labels'
import { useDialogs } from '../dialogs-hooks'
import { DialogThread } from './dialog-thread'

/**
 * Вкладка «Переписка» в «Общении». docs/03, раздел 8 · docs/02, раздел 5.15.1.
 *
 * ЖАЛОБЫ И ПРЕДЛОЖЕНИЯ — ЗДЕСЬ ЖЕ, ФИЛЬТРОМ: это тот же разговор с тем же гостем, и вторая
 * похожая вкладка заставляла бы искать его в двух местах.
 *
 * ОТКРЫТАЯ ПЕРЕПИСКА — В АДРЕСЕ (`dialog`): сюда ведёт кнопка «Написать» из карточки гостя.
 * На широком экране список рядом, на телефоне переписка вместо списка.
 */

const FILTERS: ReadonlyArray<{ value: AdminDialogsFilter | null; label: TranslationKey }> = [
  { value: null, label: 'dialogs.filter.all' },
  { value: 'waiting', label: 'dialogs.filter.waiting' },
  { value: 'complaints', label: 'dialogs.filter.complaints' },
  { value: 'suggestions', label: 'dialogs.filter.suggestions' },
]

export function DialogsView(): ReactElement {
  const t = useT()
  const [params, setParams] = useSearchParams()
  const openId = params.get('dialog')

  const open = (guestId: string | null): void => {
    setParams(guestId === null ? { tab: 'messages' } : { tab: 'messages', dialog: guestId })
  }

  return (
    <section
      className={openId === null ? 'dialogs' : 'dialogs dialogs--open'}
      aria-label={t('dialogs.title')}
    >
      <DialogList openId={openId} onOpen={open} />
      {openId === null ? (
        <div className="panel dialogs__thread dialogs__thread--empty">
          <p className="state__hint">{t('dialogs.choose')}</p>
        </div>
      ) : (
        <DialogThread
          key={openId}
          guestId={openId}
          onBack={() => {
            open(null)
          }}
        />
      )}
    </section>
  )
}

function DialogList({
  openId,
  onOpen,
}: {
  openId: string | null
  onOpen: (guestId: string) => void
}): ReactElement {
  const t = useT()
  const [filter, setFilter] = useState<AdminDialogsFilter | null>(null)
  const [offset, setOffset] = useState(0)
  const dialogs = useDialogs(filter, offset)

  return (
    <div className="panel dialogs__list">
      <div className="filter-chips" role="group" aria-label={t('dialogs.filter.label')}>
        {FILTERS.map((option) => (
          <button
            key={option.label}
            className={`chip filter-chip ${option.value === filter ? 'chip--good' : 'chip--neutral'}`}
            type="button"
            aria-pressed={option.value === filter}
            onClick={() => {
              setFilter(option.value)
              setOffset(0)
            }}
          >
            {t(option.label)}
          </button>
        ))}
      </div>

      {dialogs.isPending ? (
        <p className="state__hint" role="status">
          {t('common.loading')}
        </p>
      ) : dialogs.isError ? (
        <div role="alert">
          <p className="state__hint state__hint--error">{dialogs.error.message}</p>
          <button className="button" type="button" onClick={() => void dialogs.refetch()}>
            {t('common.retry')}
          </button>
        </div>
      ) : (
        <>
          <p className="field__hint">
            {dialogs.data.waiting === 0
              ? t('dialogs.allAnswered')
              : fill(t('dialogs.waiting'), { n: dialogs.data.waiting })}
          </p>

          {dialogs.data.items.length === 0 ? (
            <p className="state__hint">
              {t(filter === null ? 'dialogs.empty' : 'dialogs.emptyFiltered')}
            </p>
          ) : (
            <ul className="dialog-rows">
              {dialogs.data.items.map((item) => (
                <li key={item.guest.guestId}>
                  <DialogRow
                    item={item}
                    open={item.guest.guestId === openId}
                    onOpen={() => {
                      onOpen(item.guest.guestId)
                    }}
                  />
                </li>
              ))}
            </ul>
          )}

          {dialogs.data.total > ADMIN_DIALOGS_PAGE ? (
            <div className="pager">
              <button
                className="button"
                type="button"
                disabled={offset === 0}
                onClick={() => {
                  setOffset(Math.max(0, offset - ADMIN_DIALOGS_PAGE))
                }}
              >
                {t('dialogs.prev')}
              </button>
              <button
                className="button"
                type="button"
                disabled={offset + ADMIN_DIALOGS_PAGE >= dialogs.data.total}
                onClick={() => {
                  setOffset(offset + ADMIN_DIALOGS_PAGE)
                }}
              >
                {t('dialogs.next')}
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}

function DialogRow({
  item,
  open,
  onOpen,
}: {
  item: AdminDialogItem
  open: boolean
  onOpen: () => void
}): ReactElement {
  const t = useT()

  return (
    <button
      className={open ? 'dialog-row dialog-row--open' : 'dialog-row'}
      type="button"
      aria-current={open}
      onClick={onOpen}
    >
      <span className="dialog-row__name">{item.guest.displayName ?? t('guests.noName')}</span>
      <time className="dialog-row__time" dateTime={item.lastMessageAt}>
        {formatDateTime(item.lastMessageAt)}
      </time>
      <span className="dialog-row__text">
        {item.lastKind === null ? null : (
          <span className={item.lastKind === 'COMPLAINT' ? 'dialog-row__kind' : undefined}>
            {t(KIND_LABELS[item.lastKind])}:{' '}
          </span>
        )}
        {item.lastAuthor === 'TEAM' ? `${t('dialogs.you')}: ` : ''}
        {item.lastText}
      </span>
      {item.unread > 0 ? (
        <span className="count-badge" aria-label={fill(t('dialogs.unread'), { n: item.unread })}>
          {item.unread}
        </span>
      ) : item.stopped ? (
        <span className="dialog-row__stopped">{t('dialogs.stopped')}</span>
      ) : null}
    </button>
  )
}
