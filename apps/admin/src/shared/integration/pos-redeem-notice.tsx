import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useT } from '../i18n'
import { useIntegrationSummary } from './hooks'

/**
 * «Касса POSitive этот код не погасит». Круг 2 проверки, находка Б1.
 *
 * С 15.12.2026 касса POSitive подарки и промокоды лояльности гасит сама — это говорит
 * сервер (`redeemsGifts`), и плашки нет. Не гасит (переменная на сервере снята, старая
 * касса) — кассир ответит «Такого купона нет», поэтому честно говорим, где код погасят:
 * здесь, «Касса → Погасить промокод».
 *
 * Без подключённой кассы и пока флаг не пришёл — ничего: заведение со своей
 * кассой лояльности гасит код там же, где и раньше.
 */
export function PosRedeemNotice(): ReactElement | null {
  const t = useT()
  const summary = useIntegrationSummary()

  if (summary.data?.connected !== true || summary.data.redeemsGifts) {
    return null
  }

  return (
    <p className="pos-redeem-notice" role="note">
      {t('posRedeem.notice')} <Link to="/pos">{t('posRedeem.where')}</Link>
    </p>
  )
}
