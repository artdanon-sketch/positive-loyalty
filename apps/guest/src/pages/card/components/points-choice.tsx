import type { PointsIntent } from '@positive/contracts'
import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n/i18n-context'
import { useSavePointsIntent } from '../hooks'

const CHOICES = ['SAVE', 'SPEND'] as const

/**
 * «Коплю / Трачу» под баллами и кодом. Владелец 25.12.2026: «кассир спрашивает вы копите баллы
 * или тратите, и гости часто не понимают, что их спрашивают… чтобы гости сами в приложении
 * выставляли». Кассир видит выбор, как только прочёл код.
 *
 * НЕ ВЫБРАНО — ПОДСВЕЧЕНО «КОПЛЮ»: без просьбы гостя баллы никто не тратит, это и есть умолчание.
 * Списание проводит кассир: выбор сам баллов не двигает.
 */
export function PointsChoice({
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
      <div className="points-choice__row" role="group" aria-label={t('choice.label')}>
        {CHOICES.map((choice) => (
          <button
            key={choice}
            className="points-choice__button"
            type="button"
            aria-pressed={chosen === choice}
            onClick={() => {
              // Нажатие на подсвеченное «Коплю» — тоже выбор, если его ещё не было.
              if (intent !== choice) {
                save.mutate(choice)
              }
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
      </p>
    </div>
  )
}
