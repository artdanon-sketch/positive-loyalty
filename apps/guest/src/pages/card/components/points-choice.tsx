import type { PointsIntent } from '@positive/contracts'
import { useState } from 'react'
import type { ReactElement } from 'react'

import { useT } from '../../../shared/i18n/i18n-context'
import { useSavePointsIntent } from '../hooks'

const CHOICES = ['SAVE', 'SPEND'] as const

/** Ответ сервера застрял — код открываем и без него: у кассы ждать нечего, гость скажет словами. */
const ANSWER_WAIT_MS = 3_000

/**
 * Код закрыт — не подсвечено ничего: выбирает гость, а не мы за него. Код открыт, а выбора на
 * сервере нет (чек уже прошёл, не сохранилось) — «Коплю»: без просьбы гостя баллы не тратят.
 * Списание проводит кассир: выбор сам баллов не двигает. Держится час и до первого чека —
 * решает сервер (`apps/api/src/core/points-intent.ts`).
 */
export function PointsChoice({
  intent,
  earns,
  open,
  onSend,
  onAnswer,
}: {
  intent: PointsIntent | null
  earns: boolean
  /** Код уже открыт. */
  open: boolean
  onSend: () => void
  /** Выбор дошёл — или не дойдёт: код можно показывать. */
  onAnswer: () => void
}): ReactElement {
  const t = useT()
  const save = useSavePointsIntent()
  const chosen = intent ?? (open ? 'SAVE' : null)
  // Менял выбор при открытом коде: касса могла прочесть его раньше.
  const [late, setLate] = useState(false)

  const choose = (choice: PointsIntent): void => {
    setLate(open)
    onSend()
    window.setTimeout(onAnswer, ANSWER_WAIT_MS)
    // И на уже подсвеченное: выбор действует час, повторное нажатие его продлевает.
    save.mutate(choice, { onSettled: onAnswer })
  }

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
              choose(choice)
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
            : chosen === null
              ? 'choice.opens'
              : chosen === 'SPEND'
                ? 'choice.spendHint'
                : earns
                  ? 'choice.saveHint'
                  : 'choice.keepHint',
        )}
        {save.isSuccess && late ? ` ${t('choice.scanned')}` : null}
      </p>
    </div>
  )
}
