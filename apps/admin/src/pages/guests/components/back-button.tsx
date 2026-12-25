import type { ReactElement, Ref } from 'react'

import { useT } from '../../../shared/i18n'

/** «К списку гостей» — над карточкой на телефоне. */
export function BackButton({
  onBack,
  label,
  ref,
}: {
  onBack: () => void
  label?: string
  ref?: Ref<HTMLButtonElement>
}): ReactElement {
  const t = useT()

  return (
    <button ref={ref} className="profile__back" type="button" onClick={onBack}>
      <svg
        viewBox="0 0 24 24"
        width="20"
        height="20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M15 5l-7 7 7 7" />
      </svg>
      {label ?? t('guestCard.back')}
    </button>
  )
}
