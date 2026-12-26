import type { ReactElement, ReactNode } from 'react'
import { visitItemWords } from '@positive/contracts'
import type { VisitActivity } from '@positive/contracts'
import { Link } from 'react-router-dom'

import { fill } from '../../../shared/format/fill'
import { formatDate, formatDateTime } from '../../../shared/format/format'
import { useLocale, useT } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { useAdminVisitCard, useVisitActivity, useVoidMark } from '../hooks'

/** Кто копит, что отметили и какие подарки ждут. */
export function Activity(): ReactElement {
  const t = useT()
  const query = useVisitActivity()
  const needed = useAdminVisitCard().data?.card?.needed ?? 0

  if (query.isPending) {
    return <p role="status">{t('common.loading')}</p>
  }
  if (query.isError) {
    return (
      <p className="state__hint state__hint--error" role="alert">
        {query.error.message}{' '}
        <button className="link-button" type="button" onClick={() => void query.refetch()}>
          {t('common.retry')}
        </button>
      </p>
    )
  }

  const { marks30, giftsWaiting, giftsGiven, guests, marks, gifts } = query.data
  const stats: ReadonlyArray<readonly [TranslationKey, number]> = [
    ['visitCard.stat.marks', marks30],
    ['visitCard.stat.waiting', giftsWaiting],
    ['visitCard.stat.given', giftsGiven],
  ]

  return (
    <>
      <div className="broadcast-stats">
        {stats.map(([label, value]) => (
          <div className="broadcast-stats__item" key={label}>
            <span className="broadcast-stats__label">{t(label)}</span>
            <b className="broadcast-stats__value">{value}</b>
          </div>
        ))}
      </div>

      <Table
        title="visitCard.guests"
        empty="visitCard.guests.empty"
        columns={[
          'visitCard.col.guest',
          'visitCard.col.done',
          'visitCard.col.gifts',
          'visitCard.col.last',
        ]}
        rows={guests.map((row) => ({
          key: row.guest.guestId,
          cells: [
            <GuestLink key="guest" guest={row.guest} />,
            fill(t('pos.visits.count'), { done: row.done, needed }),
            row.giftsWaiting,
            formatDate(row.lastAt),
          ],
        }))}
      />
      <Gifts gifts={gifts} />
      <Marks marks={marks} />
    </>
  )
}

function Gifts({ gifts }: { gifts: VisitActivity['gifts'] }): ReactElement {
  const t = useT()
  const locale = useLocale()

  return (
    <Table
      title="visitCard.gifts"
      empty="visitCard.gifts.empty"
      columns={[
        'visitCard.col.guest',
        'visitCard.col.service',
        'visitCard.col.state',
        'visitCard.col.staff',
      ]}
      rows={gifts.map((row) => ({
        key: row.id,
        cells: [
          <GuestLink key="guest" guest={row.guest} />,
          visitItemWords(row.item, locale),
          fill(t(`visitCard.gift.${row.state}`), { date: formatDate(row.redeemedAt) }),
          row.staff ?? '',
        ],
      }))}
    />
  )
}

function Marks({ marks }: { marks: VisitActivity['marks'] }): ReactElement {
  const t = useT()
  const locale = useLocale()
  const undo = useVoidMark()

  return (
    <>
      <Table
        title="visitCard.marks"
        empty="visitCard.guests.empty"
        columns={[
          'visitCard.col.when',
          'visitCard.col.guest',
          'visitCard.col.service',
          'visitCard.col.staff',
          'visitCard.col.state',
        ]}
        rows={marks.map((row) => ({
          key: row.id,
          cells: [
            formatDateTime(row.at),
            <GuestLink key="guest" guest={row.guest} />,
            visitItemWords(row.item, locale),
            row.staff ?? '',
            row.voidedAt !== null ? (
              t('visitCard.mark.voided')
            ) : row.canVoid ? (
              <button
                key="void"
                className="button"
                type="button"
                disabled={undo.isPending}
                onClick={() => {
                  undo.mutate(row.id)
                }}
              >
                {t('visitCard.mark.void')}
              </button>
            ) : null,
          ],
        }))}
      />
      {undo.isError ? (
        <p className="state__hint state__hint--error" role="alert">
          {undo.error.message}
        </p>
      ) : null}
    </>
  )
}

function GuestLink({ guest }: { guest: { guestId: string; name: string | null } }): ReactElement {
  const t = useT()

  return <Link to={`/guests?guest=${guest.guestId}`}>{guest.name ?? t('visitCard.noName')}</Link>
}

function Table({
  title,
  empty,
  columns,
  rows,
}: {
  title: TranslationKey
  empty: TranslationKey
  columns: readonly TranslationKey[]
  rows: ReadonlyArray<{ readonly key: string; readonly cells: readonly ReactNode[] }>
}): ReactElement {
  const t = useT()

  return (
    <section className="panel" aria-label={t(title)}>
      <h2 className="panel__title">{t(title)}</h2>
      {rows.length === 0 ? (
        <p className="state__hint">{t(empty)}</p>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column}>{t(column)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ key, cells }) => (
                <tr key={key}>
                  {cells.map((cell, index) => (
                    <td key={columns[index]}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
