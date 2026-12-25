import { useEffect, useRef } from 'react'
import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useAuth } from '../../../shared/auth/auth-context'
import { useT } from '../../../shared/i18n'
import { useGuestCard } from '../hooks'
import { GiftForm } from './gift-form'
import { GuestFacts } from './guest-facts'
import { GuestNoteForm } from './guest-note-form'
import { GuestPointsForm } from './guest-points-form'
import { GuestReferralCash } from './guest-referral-cash'
import { GuestSummary } from './guest-summary'
import { GuestTagsForm } from './guest-tags-form'
import { GuestTierForm } from './guest-tier-form'
import { GuestTimeline } from './guest-timeline'

/**
 * Карточка гостя — справа от списка, а на телефоне отдельным экраном (вид «День +
 * Гости», выбран владельцем 25.12.2026). Следующий гость у стойки — в одном шаге.
 *
 * Заметка и теги в разметке раньше истории: «аллергия на арахис» должна попасться на
 * глаза и на телефоне, где колонки складываются в одну. Статус, баллы вручную и
 * награда за друзей — у владельца (docs/11, У5).
 *
 * `onBack` есть только на телефоне: там карточка сменяет список, поэтому фокус уходит
 * на «Назад», а Esc возвращает к списку. Рядом со списком карточка фокус не отбирает.
 */
export function GuestCard({
  guestId,
  onBack,
  onTouch,
}: {
  guestId: string
  onBack: (() => void) | null
  /** Карточки коснулись — мышью, пальцем или клавиатурой. */
  onTouch?: () => void
}): ReactElement {
  const t = useT()
  const card = useGuestCard(guestId)
  const isOwner = useAuth().session?.subject.role === 'OWNER'
  const backRef = useRef<HTMLButtonElement>(null)
  const onBackRef = useRef(onBack)

  useEffect(() => {
    onBackRef.current = onBack
  })

  useEffect(() => {
    backRef.current?.focus()

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onBackRef.current?.()
      }
    }

    document.addEventListener('keydown', onKey)

    return () => {
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  return (
    <section
      className="profile"
      onPointerDownCapture={onTouch}
      onFocusCapture={onTouch}
      aria-labelledby={card.isSuccess ? 'guest-card-title' : undefined}
      aria-label={card.isSuccess ? undefined : t('guestCard.title')}
    >
      {onBack === null ? null : (
        <button ref={backRef} className="profile__back" type="button" onClick={onBack}>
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
          {t('guestCard.back')}
        </button>
      )}

      {card.isPending ? (
        <div className="state" role="status">
          <p className="state__title">{t('common.loading')}</p>
        </div>
      ) : card.isError ? (
        <div className="state state--error" role="alert">
          <p className="state__title">{t('common.error.title')}</p>
          <p className="state__hint">{card.error.message}</p>
          <button
            className="button button--primary"
            type="button"
            onClick={() => {
              void card.refetch()
            }}
          >
            {t('common.retry')}
          </button>
        </div>
      ) : (
        <>
          <GuestSummary card={card.data} />

          {/* Раскрытая форма занимает всю строку под кнопками, остальные остаются на месте. */}
          <div className="profile__actions">
            {isOwner ? <GuestPointsForm guestId={guestId} /> : null}
            <GiftForm guestId={guestId} isMain={!isOwner} />
            <Link className="button" to={`/reviews?tab=messages&dialog=${guestId}`}>
              {t('dialogs.write')}
            </Link>
            {isOwner ? <GuestTierForm guestId={guestId} current={card.data.tier} /> : null}
          </div>

          <div className="profile__columns">
            <div className="profile__aside">
              <GuestNoteForm guestId={guestId} note={card.data.note} />
              <GuestTagsForm guestId={guestId} current={card.data.tags} />
              <GuestFacts card={card.data} />
              {isOwner ? <GuestReferralCash guestId={guestId} /> : null}
            </div>
            <GuestTimeline card={card.data} />
          </div>
        </>
      )}
    </section>
  )
}
