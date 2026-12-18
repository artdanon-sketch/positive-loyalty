import type { AdminLedgerEntry, GuestHistoryKind, LedgerType } from '@positive/contracts'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { fill } from '../../shared/format/fill'
import { formatBaht, formatDateTime, formatSignedBaht } from '../../shared/format/format'
import { useT } from '../../shared/i18n'
import type { TranslationKey } from '../../shared/i18n'
import { useLedgerPage, OPERATIONS_PAGE_SIZE } from './hooks'

/**
 * Экран «Операции»: журнал заведения как он есть.
 * docs/03, раздел 1 — «список операций и гостей, без графиков» (Срез 1).
 *
 * КРУГ 2, В2 И В3. Строка говорит, что это было и с кем: смысл записи — тем же
 * разбором, что история гостя (сервер, `history-kind.ts`), гость — ссылкой на его
 * карточку, чек — номером, который видел кассир, а не идентификатором кассы.
 * Фильтр — по типу записи: 400 строк по 20 без него не прочитать.
 */

const TYPE_LABELS: Readonly<Record<AdminLedgerEntry['type'], TranslationKey>> = {
  EARN: 'ops.type.earn',
  REDEEM: 'ops.type.redeem',
  REVERSAL: 'ops.type.reversal',
  EXPIRE: 'ops.type.expire',
  ADJUST: 'ops.type.adjust',
  GRANT: 'ops.type.grant',
}

const KIND_LABELS: Readonly<Record<GuestHistoryKind, TranslationKey>> = {
  PURCHASE: 'ops.kind.PURCHASE',
  POINTS_PAYMENT: 'ops.kind.POINTS_PAYMENT',
  REFUND: 'ops.kind.REFUND',
  GIFT_FOR_POINTS: 'ops.kind.GIFT_FOR_POINTS',
  GIFT_CANCELLED: 'ops.kind.GIFT_CANCELLED',
  WELCOME: 'ops.kind.WELCOME',
  REFERRAL_FRIEND: 'ops.kind.REFERRAL_FRIEND',
  REFERRAL_SHARE: 'ops.kind.REFERRAL_SHARE',
  REFERRAL_SHARE_VOID: 'ops.kind.REFERRAL_SHARE_VOID',
  REFERRAL_FRIEND_VOID: 'ops.kind.REFERRAL_FRIEND_VOID',
  POINTS_RETURNED: 'ops.kind.POINTS_RETURNED',
  BIRTHDAY: 'ops.kind.BIRTHDAY',
  BROADCAST_GIFT: 'ops.kind.BROADCAST_GIFT',
  GIFT: 'ops.kind.GIFT',
  MANUAL: 'ops.kind.MANUAL',
  EXPIRE: 'ops.kind.EXPIRE',
  OTHER: 'ops.kind.OTHER',
}

const FILTERS: ReadonlyArray<{ value: LedgerType; label: TranslationKey }> = [
  { value: 'EARN', label: 'ops.filter.EARN' },
  { value: 'REDEEM', label: 'ops.filter.REDEEM' },
  { value: 'REVERSAL', label: 'ops.filter.REVERSAL' },
  { value: 'ADJUST', label: 'ops.filter.ADJUST' },
  { value: 'GRANT', label: 'ops.filter.GRANT' },
  { value: 'EXPIRE', label: 'ops.filter.EXPIRE' },
]

/** У этих записей `refId` — чек кассы; у остальных — товар витрины или участие друга. */
const RECEIPT_KINDS: ReadonlySet<GuestHistoryKind> = new Set([
  'PURCHASE',
  'POINTS_PAYMENT',
  'REFUND',
  'POINTS_RETURNED',
])

/**
 * Номер чека, который видел кассир. Касса не прислала номер — хвост идентификатора:
 * его хватает сверить с кассой, а UUID целиком не читается. API без `detail` — как раньше.
 */
const receiptOf = (entry: AdminLedgerEntry, t: ReturnType<typeof useT>): string => {
  if (entry.receiptNumber) {
    return fill(t('ops.receiptNo'), { number: entry.receiptNumber })
  }
  if (entry.kind === undefined) {
    return entry.refId ?? '—'
  }
  return entry.refId !== null && RECEIPT_KINDS.has(entry.kind) ? `…${entry.refId.slice(-6)}` : '—'
}

const TYPE_TONES: Readonly<Record<AdminLedgerEntry['type'], string>> = {
  EARN: 'chip--good',
  REDEEM: 'chip--neutral',
  REVERSAL: 'chip--bad',
  EXPIRE: 'chip--neutral',
  ADJUST: 'chip--neutral',
  GRANT: 'chip--good',
}

export function OperationsPage(): ReactElement {
  const t = useT()
  const [offset, setOffset] = useState(0)
  const [type, setType] = useState<LedgerType | null>(null)
  const query = useLedgerPage(offset, type)

  return (
    <section className="page">
      <header className="page__head">
        <h1 className="page__title">{t('ops.title')}</h1>
        <p className="page__subtitle">{t('ops.subtitle')}</p>
      </header>

      <div className="field ops__filter">
        <label className="field__label" htmlFor="ops-type">
          {t('ops.filter.label')}
        </label>
        <select
          id="ops-type"
          className="field__input"
          value={type ?? ''}
          onChange={(event) => {
            setType(event.target.value === '' ? null : (event.target.value as LedgerType))
            setOffset(0)
          }}
        >
          <option value="">{t('ops.filter.all')}</option>
          {FILTERS.map((filter) => (
            <option key={filter.value} value={filter.value}>
              {t(filter.label)}
            </option>
          ))}
        </select>
      </div>

      {query.isPending ? (
        <div className="state" role="status">
          <p className="state__title">{t('common.loading')}</p>
        </div>
      ) : query.isError ? (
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
      ) : query.data.items.length === 0 ? (
        <div className="state">
          <p className="state__title">{t('ops.empty.title')}</p>
          <p className="state__hint">{t('ops.empty.hint')}</p>
        </div>
      ) : (
        <>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('ops.col.when')}</th>
                  <th>{t('ops.col.guest')}</th>
                  <th>{t('ops.col.type')}</th>
                  <th>{t('ops.col.receipt')}</th>
                  <th className="data-table__num">{t('ops.col.amount')}</th>
                  <th className="data-table__num">{t('ops.col.balance')}</th>
                </tr>
              </thead>
              <tbody>
                {query.data.items.map((entry) => (
                  <tr key={entry.id}>
                    <td>{formatDateTime(entry.createdAt)}</td>
                    <td>
                      <Link to={`/guests?guest=${entry.guestId}`}>
                        {entry.guestName === undefined
                          ? '—'
                          : (entry.guestName ?? t('guests.noName'))}
                      </Link>
                    </td>
                    <td>
                      <span className={`chip ${TYPE_TONES[entry.type]}`}>
                        {t(
                          entry.kind === undefined
                            ? TYPE_LABELS[entry.type]
                            : KIND_LABELS[entry.kind],
                        )}
                      </span>
                      {entry.note ? <span className="ops__note"> {entry.note}</span> : null}
                      {entry.teamTest ? (
                        <span className="ops__note"> {t('ops.teamTest')}</span>
                      ) : null}
                    </td>
                    <td>{receiptOf(entry, t)}</td>
                    <td
                      className={`data-table__num ${entry.amount > 0 ? 'amount--in' : entry.amount < 0 ? 'amount--out' : ''}`}
                    >
                      {formatSignedBaht(entry.amount)}
                    </td>
                    <td className="data-table__num">{formatBaht(entry.balanceAfter)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pager
            offset={offset}
            shown={query.data.items.length}
            total={query.data.total}
            onOffsetChange={setOffset}
          />
        </>
      )}
    </section>
  )
}

function Pager(props: {
  offset: number
  shown: number
  total: number
  onOffsetChange: (offset: number) => void
}): ReactElement {
  const t = useT()
  const from = props.offset + 1
  const to = props.offset + props.shown

  return (
    <nav className="pager" aria-label={t('common.pager.label')}>
      <button
        className="button"
        type="button"
        disabled={props.offset === 0}
        onClick={() => {
          props.onOffsetChange(Math.max(0, props.offset - OPERATIONS_PAGE_SIZE))
        }}
      >
        {t('common.pager.prev')}
      </button>
      <span className="pager__info">
        {from}–{to} {t('common.pager.of')} {props.total}
      </span>
      <button
        className="button"
        type="button"
        disabled={to >= props.total}
        onClick={() => {
          props.onOffsetChange(props.offset + OPERATIONS_PAGE_SIZE)
        }}
      >
        {t('common.pager.next')}
      </button>
    </nav>
  )
}
