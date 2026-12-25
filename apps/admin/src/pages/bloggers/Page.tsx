import type { ReactElement } from 'react'
import type { AdminPartner } from '@positive/contracts'

import { SectionTabs } from '../../app/section-tabs'
import { useAuth } from '../../shared/auth/auth-context'
import { fill } from '../../shared/format/fill'
import { formatBaht, formatPercent } from '../../shared/format/format'
import { useT } from '../../shared/i18n'
import type { TranslationKey } from '../../shared/i18n'
import { BloggerPayout } from './components/blogger-payout'
import { useBloggers } from './hooks'

/**
 * «Блогеры» — партнёры, которые приводят гостей. docs/02, раздел 5.6.13.
 *
 * Блогера заводят в POSik («Новый блогер»): там промокод, скидка подписчикам и
 * ставка. Здесь — сколько гостей он привёл, сколько они оплатили деньгами,
 * сколько ему начислено, выплачено и к выплате, и кнопка «Выплачено» у владельца.
 *
 * КАРТОЧКА, А НЕ ТАБЛИЦА. Девять колонок на планшете уезжали вправо вместе с
 * «К выплате» и кнопкой — ровно тем, ради чего владелец открывает раздел
 * (проверка на стенде 16.12.2026). «К выплате» — первой плиткой и крупно.
 *
 * «НА ВЫДЕРЖКЕ» — ещё не к выплате: возврат в эти дни снимет начисление без
 * разговора с блогером. «К выплате» меньше нуля — возврат после выплаты; гасится
 * следующими начислениями.
 */
export function BloggersPage(): ReactElement {
  const t = useT()
  const query = useBloggers()
  const isOwner = useAuth().session?.subject.role === 'OWNER'

  return (
    <section className="page">
      <header className="page__head">
        <h1 className="page__title">{t('bloggers.title')}</h1>
        <p className="page__subtitle">{t('bloggers.subtitle')}</p>
      </header>

      <SectionTabs section="partners" />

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
        <ul className="bloggers">
          {query.data.items.map((partner) => (
            <BloggerCard key={partner.id} partner={partner} isOwner={isOwner} />
          ))}
        </ul>
      )}

      <p className="page__note">{t('bloggers.note')}</p>
    </section>
  )
}

function BloggerCard({
  partner,
  isOwner,
}: {
  partner: AdminPartner
  isOwner: boolean
}): ReactElement {
  const t = useT()
  const { totals } = partner

  const terms = [
    fill(t('bloggers.terms.pct'), { pct: formatPercent(partner.pct) }),
    ...(partner.firstOrderFixed > 0
      ? [fill(t('bloggers.terms.fixed'), { amount: formatBaht(partner.firstOrderFixed) })]
      : []),
    partner.months === null
      ? t('bloggers.terms.forever')
      : fill(t('bloggers.terms.months'), { months: partner.months }),
    ...(partner.cap === null
      ? []
      : [fill(t('bloggers.terms.cap'), { amount: formatBaht(partner.cap) })]),
    t(partner.payout === 'points' ? 'bloggers.terms.points' : 'bloggers.terms.money'),
  ].join(' · ')

  const stats: ReadonlyArray<{ label: TranslationKey; value: string }> = [
    { label: 'bloggers.col.guests', value: String(totals.guests) },
    { label: 'bloggers.col.orders', value: String(totals.orders) },
    { label: 'bloggers.col.revenue', value: formatBaht(totals.revenue) },
    { label: 'bloggers.col.accrued', value: formatBaht(totals.accrued) },
    { label: 'bloggers.col.holding', value: formatBaht(totals.holding) },
    { label: 'bloggers.col.paid', value: formatBaht(totals.paid) },
  ]

  const titleId = `blogger-${partner.id}`

  return (
    <li className="blogger" aria-labelledby={titleId}>
      <div className="blogger__head">
        <div className="blogger__who">
          <h2 className="blogger__name" id={titleId}>
            {partner.name} <code className="blogger__code">{partner.promoCode}</code>
          </h2>
          <p className="blogger__terms">{terms}</p>
          {partner.isActive && partner.linked ? null : (
            <p className="blogger__chips">
              {partner.isActive ? null : (
                <span className="chip chip--muted">{t('bloggers.state.off')}</span>
              )}
              {partner.linked ? null : (
                <span className="chip chip--muted">{t('bloggers.state.unlinked')}</span>
              )}
            </p>
          )}
        </div>
        <div className="blogger__due">
          <span className="blogger__dueLabel">{t('bloggers.col.due')}</span>
          <b
            className={
              totals.due < 0 ? 'blogger__dueValue referral-cash__minus' : 'blogger__dueValue'
            }
          >
            {formatBaht(totals.due)}
          </b>
        </div>
      </div>

      <dl className="blogger__stats">
        {stats.map((stat) => (
          <div key={stat.label}>
            <dt>{t(stat.label)}</dt>
            <dd>{stat.value}</dd>
          </div>
        ))}
      </dl>

      {isOwner ? <BloggerPayout partner={partner} /> : null}
    </li>
  )
}
