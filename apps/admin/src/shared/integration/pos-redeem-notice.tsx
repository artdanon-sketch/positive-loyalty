import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useT } from '../i18n'
import { useIntegrationSummary } from './hooks'

/**
 * «Касса POSitive этот код не погасит». Круг 2 проверки, находка Б1.
 *
 * Код подарка и промокод акции касса POSitive не гасит: она только находит гостя,
 * начисляет и списывает баллы. Кассир вводит код в поле купона — «Такого купона
 * нет». Пока владелец не решил, как сводить промокоды кассы и лояльности, честно
 * говорим, где код погасят, — здесь, «Касса → Погасить промокод».
 *
 * Без подключённой кассы и пока флаг не пришёл — ничего: заведение со своей
 * кассой лояльности гасит код там же, где и раньше.
 */
export function PosRedeemNotice(): ReactElement | null {
  const t = useT()
  const summary = useIntegrationSummary()

  if (summary.data?.connected !== true) {
    return null
  }

  return (
    <p className="pos-redeem-notice" role="note">
      {t('posRedeem.notice')} <Link to="/pos">{t('posRedeem.where')}</Link>
    </p>
  )
}
