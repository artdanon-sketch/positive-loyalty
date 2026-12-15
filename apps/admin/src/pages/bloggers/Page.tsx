import type { ReactElement } from 'react'
import type { AdminPartner } from '@positive/contracts'

import { useAuth } from '../../shared/auth/auth-context'
import { fill } from '../../shared/format/fill'
import { formatBaht } from '../../shared/format/format'
import { useT } from '../../shared/i18n'
import { BloggerPayout } from './components/blogger-payout'
import { useBloggers } from './hooks'

/**
 * «Блогеры» — партнёры, которые приводят гостей. docs/02, раздел 5.6.12.
 *
 * Блогера заводят в POSik («Новый блогер»): там промокод, скидка подписчикам и
 * ставка. Здесь — сколько гостей он привёл, сколько они оплатили деньгами,
 * сколько ему начислено, выплачено и к выплате, и кнопка «Выплачено» у владельца.
 *
 * «НА ВЫДЕРЖКЕ» — ещё не к выплате: возврат в эти дни снимет начисление без
 * разговора с блогером. «К выплате» меньше нуля — возврат после выплаты; гасится
 * следующими начислениями.
 */
export function BloggersPage(): ReactElement {
  const t = useT()
  const query = useBloggers()
  const isOwner = useAuth().session?.subject.role === 'OWNER'

  const terms = (partner: AdminPartner): string => {
    const parts = [fill(t('bloggers.terms.pct'), { pct: String(partner.pct) })]

    if (partner.firstOrderFixed > 0) {
      parts.push(fill(t('bloggers.terms.fixed'), { amount: formatBaht(partner.firstOrderFixed) }))
    }

    parts.push(
      partner.months === null
        ? t('bloggers.terms.forever')
        : fill(t('bloggers.terms.months'), { months: String(partner.months) }),
    )

    if (partner.cap !== null) {
      parts.push(fill(t('bloggers.terms.cap'), { amount: formatBaht(partner.cap) }))
    }

    parts.push(t(partner.payout === 'points' ? 'bloggers.terms.points' : 'bloggers.terms.money'))

    return parts.join(' · ')
  }

  return (
    <section className="page">
      <header className="page__head">
        <h1 className="page__title">{t('bloggers.title')}</h1>
        <p className="page__subtitle">{t('bloggers.subtitle')}</p>
      </header>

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
          <p className="state__title">{t('bloggers.empty.title')}</p>
          <p className="state__hint">{t('bloggers.empty.hint')}</p>
        </div>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('bloggers.col.name')}</th>
                <th>{t('bloggers.col.guests')}</th>
                <th>{t('bloggers.col.orders')}</th>
                <th>{t('bloggers.col.revenue')}</th>
                <th>{t('bloggers.col.accrued')}</th>
                <th>{t('bloggers.col.holding')}</th>
                <th>{t('bloggers.col.paid')}</th>
                <th>{t('bloggers.col.due')}</th>
                {isOwner ? <th>{t('bloggers.col.actions')}</th> : null}
              </tr>
            </thead>
            <tbody>
              {query.data.items.map((partner) => (
                <tr key={partner.id}>
                  <td>
                    <strong>{partner.name}</strong> <code>{partner.promoCode}</code>{' '}
                    {partner.isActive ? null : (
                      <span className="chip chip--muted">{t('bloggers.state.off')}</span>
                    )}
                    {partner.linked ? null : (
                      <span className="chip chip--muted">{t('bloggers.state.unlinked')}</span>
                    )}
                    <br />
                    <span className="state__hint">{terms(partner)}</span>
                  </td>
                  <td>{partner.totals.guests}</td>
                  <td>{partner.totals.orders}</td>
                  <td>{formatBaht(partner.totals.revenue)}</td>
                  <td>{formatBaht(partner.totals.accrued)}</td>
                  <td>{formatBaht(partner.totals.holding)}</td>
                  <td>{formatBaht(partner.totals.paid)}</td>
                  <td className={partner.totals.due < 0 ? 'referral-cash__minus' : undefined}>
                    {formatBaht(partner.totals.due)}
                  </td>
                  {isOwner ? (
                    <td>
                      <BloggerPayout partner={partner} />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="page__note">{t('bloggers.note')}</p>
    </section>
  )
}
