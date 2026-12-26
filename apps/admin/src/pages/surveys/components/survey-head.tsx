import type { ReactElement, ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { useT } from '../../../shared/i18n'

export function SurveyHead({ children }: { children: ReactNode }): ReactElement {
  const t = useT()

  return (
    <header className="page__head">
      <Link className="constructor__back" to="/reviews?tab=surveys">
        ← {t('surveys.back')}
      </Link>
      {children}
    </header>
  )
}
