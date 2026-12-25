import type { PointsIntent } from '@positive/contracts'
import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n/i18n-context'
import { useSavePointsIntent, useVenuePage, useWallet } from '../hooks'

const CHOICES = ['SAVE', 'SPEND'] as const

/**
 * «Коплю / Трачу» под кодом для кассы. Владелец 26.12.2026: «этот вопрос должен появляться
 * только когда они показывают кюар для администратора» — на главной его нет.
 *
 * НЕ СПРАШИВАЕМ, ГДЕ ВЫБИРАТЬ НЕ ИЗ ЧЕГО: гость в заведении не состоит, баллов ноль (`points`
 * уже с общим счётом сети), заведение баллы не принимает, сервер старше карты.
 */
export function PointsQuestion({ tenantId }: { tenantId: string }): ReactElement | null {
  const wallet = useWallet().data
  const { data: terms } = useVenuePage(tenantId)
  const membership = wallet?.memberships.find((item) => item.tenantId === tenantId)

  if (
    wallet?.pointsIntent === undefined ||
    membership === undefined ||
    membership.points <= 0 ||
    terms?.redeemRate === 0
  ) {
    return null
  }

  return (
    <PointsChoice
      intent={wallet.pointsIntent}
      earns={terms?.mode !== 'DISCOUNT' && !membership.isControlGroup}
    />
  )
}

/**
 * НЕ ВЫБРАНО — ПОДСВЕЧЕНО «КОПЛЮ»: без просьбы гостя баллы никто не тратит, это и есть умолчание.
 * Списание проводит кассир: выбор сам баллов не двигает. Держится час и до первого чека —
 * решает сервер (`apps/api/src/core/points-intent.ts`).
 */
function PointsChoice({
  intent,
  earns,
}: {
  intent: PointsIntent | null
  /** Нет — скидка вместо баллов или контрольная группа: «начислит баллы» было бы неправдой, а тратить можно. */
  earns: boolean
}): ReactElement {
  const t = useT()
  const save = useSavePointsIntent()
  const chosen = intent ?? 'SAVE'

  return (
    <div className="points-choice">
      <p className="points-choice__title" id="points-choice">
        {t('choice.label')}
      </p>
      <div className="points-choice__row" role="group" aria-labelledby="points-choice">
        {CHOICES.map((choice) => (
          <button
            key={choice}
            className="points-choice__button"
            type="button"
            aria-pressed={chosen === choice}
            onClick={() => {
              // И на уже подсвеченное: выбор действует час, повторное нажатие его продлевает.
              save.mutate(choice)
            }}
          >
            {t(choice === 'SAVE' ? 'choice.save' : 'choice.spend')}
          </button>
        ))}
      </div>
      <p className="points-choice__hint" role="status">
        {t(
          save.isError
            ? 'choice.failed'
            : chosen === 'SAVE'
              ? earns
                ? 'choice.saveHint'
                : 'choice.keepHint'
              : 'choice.spendHint',
        )}
        {/* Касса читает выбор вместе с кодом: передумал позже — узнает только от гостя. */}
        {save.isSuccess ? ` ${t('choice.scanned')}` : null}
      </p>
    </div>
  )
}
