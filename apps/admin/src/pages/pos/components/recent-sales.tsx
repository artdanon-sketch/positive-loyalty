import type { ReactElement } from 'react'

import { formatPoints, formatTime } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import { useVoid } from '../hooks'
import { minutesToVoid } from '../recent-sales'
import type { RecentSale } from '../recent-sales'
import { useNow } from '../use-now'
import { Problem } from './problem'

/** Последние операции с отменой — прямо на экране поиска, без перехода на вкладку. */
export function RecentSales({
  items,
  onVoided,
}: {
  items: readonly RecentSale[]
  onVoided: (transactionId: string) => void
}): ReactElement | null {
  const t = useT()
  const voidSale = useVoid()
  const now = useNow()

  if (items.length === 0) {
    return null
  }

  return (
    <section className="recent" aria-labelledby="recent-title">
      <h2 className="till-label" id="recent-title">
        {t('pos.recent.title')}
      </h2>
      <ul>
        {items.map((sale) => {
          const left = minutesToVoid(sale, now)

          return (
            <li key={sale.transactionId}>
              <span className="recent__time">{formatTime(sale.at)}</span>
              <span className="recent__guest">{sale.guest ?? t('pos.guest.noName')}</span>
              <span className="recent__points">
                {sale.redeemed > 0 ? `−${formatPoints(sale.redeemed)} ` : ''}
                {sale.earned > 0 || sale.redeemed === 0 ? `+${formatPoints(sale.earned)}` : ''}
              </span>
              {sale.voided === true ? (
                <span className="recent__note">{t('pos.history.voided')}</span>
              ) : left === 0 ? (
                <span className="recent__note">{t('pos.recent.manager')}</span>
              ) : (
                <button
                  className="recent__void"
                  type="button"
                  disabled={voidSale.isPending}
                  onClick={() => {
                    voidSale.mutate(
                      { transactionId: sale.transactionId, reason: 'WRONG_AMOUNT' },
                      {
                        onSuccess: () => {
                          onVoided(sale.transactionId)
                        },
                      },
                    )
                  }}
                >
                  {t('pos.done.void')} · {left} {t('pos.done.minutes')}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {voidSale.isError ? (
        <Problem title={t('pos.recent.failed')}>{voidSale.error.message}</Problem>
      ) : null}
    </section>
  )
}
