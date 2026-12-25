import type { PointsIntent } from '@positive/contracts'

import { useVenuePage, useWallet } from './hooks'

/**
 * Спрашивать ли «Коплю / Трачу» у кода для кассы. Владелец 26.12.2026: «этот вопрос должен
 * появляться только когда они показывают кюар для администратора» — на главной его нет.
 *
 * НЕ СПРАШИВАЕМ, ГДЕ ВЫБИРАТЬ НЕ ИЗ ЧЕГО: гость в заведении не состоит, баллов ноль (`points`
 * уже с общим счётом сети), заведение баллы не принимает, сервер старше карты.
 */
export function usePointsQuestion(tenantId: string | null): {
  /** Кошелька ещё нет: спрашивать ли, не знаем. */
  readonly loading: boolean
  readonly asked: boolean
  readonly intent: PointsIntent | null
  /** Нет — скидка вместо баллов или контрольная группа: «начислит баллы» было бы неправдой, а тратить можно. */
  readonly earns: boolean
} {
  const wallet = useWallet()
  const { data: terms } = useVenuePage(tenantId)
  const membership = wallet.data?.memberships.find((item) => item.tenantId === tenantId)

  return {
    loading: tenantId !== null && wallet.isPending,
    asked:
      wallet.data?.pointsIntent !== undefined &&
      membership !== undefined &&
      membership.points > 0 &&
      terms?.redeemRate !== 0,
    intent: wallet.data?.pointsIntent ?? null,
    earns: terms?.mode !== 'DISCOUNT' && membership?.isControlGroup !== true,
  }
}
