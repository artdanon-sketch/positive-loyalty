import type { ReactElement } from 'react'

import { useT } from '../i18n/i18n-context'
import { useGoBack } from './go-back'

/**
 * Шапка вложенного экрана: «назад» и заголовок. «Назад» — шаг в истории, а не
 * переход на главную: системный жест Android и кнопка ведут туда же (go-back.ts).
 * Без `back` — шапка вкладки нижнего меню: возвращаться неоткуда. `onBack` — у экрана свой
 * способ уйти (меню заведения: в истории лежат и шаги сайта).
 */
export function ScreenHead({
  title,
  back = false,
  onBack,
}: {
  title: string
  back?: boolean
  onBack?: () => void
}): ReactElement {
  const t = useT()
  const goBack = useGoBack()

  return (
    <header className="screen-head">
      {back ? (
        <button
          className="screen-head__back"
          type="button"
          aria-label={t('screen.back')}
          onClick={onBack ?? goBack}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M15 5 8 12l7 7"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      ) : null}
      <h1 className="screen-head__title">{title}</h1>
    </header>
  )
}
