import type { ReactElement } from 'react'

import { useFormat, useT } from '../../shared/i18n/i18n-context'
import { useSavings } from '../card/hooks'

/**
 * «Сэкономили за всё время» — оплаты баллами во всех заведениях (GET /guest/savings).
 * Ноль не прячем на профиле: «пока ฿0 — первая оплата баллами появится здесь» объясняет,
 * откуда цифра возьмётся. На главной блок появляется только с первой экономией.
 */
export function SavingsCard({ hideZero = false }: { hideZero?: boolean }): ReactElement | null {
  const t = useT()
  const format = useFormat()
  const savings = useSavings()

  if (!savings.isSuccess || (hideZero && savings.data.saved === 0)) {
    return null
  }

  return (
    <section className="savings" aria-labelledby="savings-title">
      <b className="savings__amount" data-numeric="">
        {format.baht(savings.data.saved)}
      </b>
      <span className="savings__badge" id="savings-title">
        {t('savings.title')}
      </span>
      <p className="savings__hint">
        {savings.data.saved === 0 ? t('savings.zero') : t('savings.hint')}
      </p>
    </section>
  )
}
