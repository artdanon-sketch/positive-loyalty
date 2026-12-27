import { useEffect, useRef } from 'react'
import type { ReactElement } from 'react'
import { Link, useSearchParams } from 'react-router-dom'

import { useAuth } from '../../../shared/auth/auth-context'
import { useT } from '../../../shared/i18n'
import { usePointsOn } from '../../visit-card/hooks'
import { useGuestCard } from '../hooks'
import { BackButton } from './back-button'
import { GiftForm } from './gift-form'
import { GuestFavorites } from './guest-favorites'
import { GuestFacts } from './guest-facts'
import { GuestNoteForm } from './guest-note-form'
import { GuestOrders } from './guest-orders'
import { GuestPointsForm } from './guest-points-form'
import { GuestReferralCash } from './guest-referral-cash'
import { GuestSummary } from './guest-summary'
import { GuestTagsForm } from './guest-tags-form'
import { GuestTierForm } from './guest-tier-form'
import { GuestTimeline } from './guest-timeline'
import { GuestVisits } from './guest-visits'
import { QueryState } from './query-state'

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
  const points = usePointsOn()
  // Из карточки сети приходят с выбранным делом: «подарить» или «баллы».
  const action = useSearchParams()[0].get('do')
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
      {onBack === null ? null : <BackButton ref={backRef} onBack={onBack} />}

      {card.data === undefined ? (
        <QueryState query={card} />
      ) : (
        <>
          <GuestSummary card={card.data} points={points} />
          {points ? null : <GuestVisits membershipId={card.data.membershipId} />}

          {/* Раскрытая форма занимает всю строку под кнопками, остальные остаются на месте. */}
          <div className="profile__actions">
            {isOwner && points ? (
              <GuestPointsForm guestId={guestId} startsOpen={action === 'points'} />
            ) : null}
            <GiftForm
              guestId={guestId}
              isMain={!isOwner || !points}
              startsOpen={action === 'gift'}
            />
            <Link className="button" to={`/reviews?tab=messages&dialog=${guestId}`}>
              {t('dialogs.write')}
            </Link>
            {isOwner && points ? (
              <GuestTierForm guestId={guestId} current={card.data.tier} />
            ) : null}
          </div>

          <div className="profile__columns">
            <div className="profile__aside">
              <GuestNoteForm guestId={guestId} note={card.data.note} />
              <GuestTagsForm guestId={guestId} current={card.data.tags} />
              <GuestFavorites favorites={card.data.favorites ?? []} />
              <GuestOrders orders={card.data.orders ?? []} />
              <GuestFacts card={card.data} />
              {isOwner && points ? <GuestReferralCash guestId={guestId} /> : null}
            </div>
            <GuestTimeline card={card.data} />
          </div>
        </>
      )}
    </section>
  )
}
