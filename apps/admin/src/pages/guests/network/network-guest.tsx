import type { NetworkGuestCard } from '@positive/contracts'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'

import { useAuth } from '../../../shared/auth/auth-context'
import { Face } from '../../../shared/face'
import { fill } from '../../../shared/format/fill'
import { formatDate, formatMoney, formatPoints } from '../../../shared/format/format'
import { useT, useTPlural } from '../../../shared/i18n'
import type { TranslationKey } from '../../../shared/i18n'
import { setNetworkView } from '../../../shared/network/use-network'
import { Sheet } from '../../../shared/ui/sheet'
import { VenuePick } from '../../../shared/ui/venue-pick'
import { BackButton } from '../components/back-button'
import { QueryState } from '../components/query-state'
import { useNetworkGuest } from './hooks'
import { NetworkTimeline } from './network-timeline'

/**
 * Гость во всех заведениях сразу: где, когда, сколько. ТОЛЬКО ЧТЕНИЕ.
 *
 * Подарок, баллы и сообщение — всегда от одного, выбранного вслух заведения: дальше
 * открывается его обычная карточка гостя со всеми её проверками и журналом.
 */

type Action = 'gift' | 'points' | 'write'

const ACTIONS: ReadonlyArray<{ id: Action; label: TranslationKey; ask: TranslationKey }> = [
  { id: 'gift', label: 'gift.open', ask: 'networkGuest.ask.gift' },
  { id: 'write', label: 'dialogs.write', ask: 'networkGuest.ask.write' },
  { id: 'points', label: 'networkGuest.points', ask: 'networkGuest.ask.points' },
]

const pathOf = (action: Action, guestId: string): string =>
  action === 'write'
    ? `/reviews?tab=messages&dialog=${guestId}`
    : `/guests?guest=${guestId}&do=${action}`

export function NetworkGuest({
  guestId,
  onBack,
  onTouch,
}: {
  guestId: string
  /** Есть только на телефоне: там карточка сменяет список. */
  onBack: (() => void) | null
  /** С карточкой начали работать: гость под рукой больше не меняется. */
  onTouch?: () => void
}): ReactElement {
  const card = useNetworkGuest(guestId)
  const backRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    backRef.current?.focus()
  }, [])

  return (
    <section
      className="profile"
      aria-labelledby={card.isSuccess ? 'guest-card-title' : undefined}
      onPointerDownCapture={onTouch}
      onFocusCapture={onTouch}
    >
      {onBack === null ? null : <BackButton ref={backRef} onBack={onBack} />}
      {card.data === undefined ? <QueryState query={card} /> : <Card card={card.data} />}
    </section>
  )
}

function Card({ card }: { card: NetworkGuestCard }): ReactElement {
  const t = useT()
  const [action, setAction] = useState<Action | null>(null)

  const about = [
    card.phone,
    card.since === null ? null : fill(t('guestCard.sinceDate'), { date: formatDate(card.since) }),
  ].filter((part) => part !== null)

  return (
    <>
      <header className="profile__who">
        <Face id={card.guestId} name={card.displayName} size="lg" />
        <div className="profile__id">
          <h2 className="profile__name" id="guest-card-title">
            {card.displayName ?? t('guests.noName')}
          </h2>
          {about.length === 0 ? null : <p>{about.join(', ')}</p>}
        </div>
      </header>

      <dl className="profile__numbers profile__numbers--three">
        <div>
          <dt>{t('guestCard.tile.visits')}</dt>
          <dd>{card.visitsTotal}</dd>
        </div>
        <div>
          <dt>{t('guestCard.tile.spent')}</dt>
          <dd>{formatMoney(card.spentTotal)}</dd>
        </div>
        <div>
          <dt>{t('guestCard.tile.average')}</dt>
          <dd>
            {card.averageCheck === null
              ? '—'
              : formatMoney(Math.floor(card.averageCheck / 100) * 100)}
          </dd>
        </div>
      </dl>

      <ul className="wallets">
        {card.wallets.map(({ points, venues }) => (
          <li key={venues.join()}>
            <b>{formatPoints(points)}</b>{' '}
            {fill(t(venues.length > 1 ? 'networkGuest.shared' : 'networkGuest.wallet'), {
              venues: venues.join(', '),
            })}
          </li>
        ))}
      </ul>

      <div className="profile__actions">
        {ACTIONS.map(({ id, label }, index) => (
          <button
            key={id}
            className={index === 0 ? 'button button--primary' : 'button'}
            type="button"
            onClick={() => {
              setAction(id)
            }}
          >
            {t(label)}
          </button>
        ))}
      </div>

      <NetworkTimeline card={card} />

      {action === null ? null : (
        <FromVenue
          card={card}
          action={action}
          onClose={() => {
            setAction(null)
          }}
        />
      )}
    </>
  )
}

/** «От какого заведения?» — и переход в него. */
function FromVenue({
  card,
  action,
  onClose,
}: {
  card: NetworkGuestCard
  action: Action
  onClose: () => void
}): ReactElement {
  const t = useT()
  const tp = useTPlural()
  const navigate = useNavigate()
  const { session, switchVenue } = useAuth()
  const [chosen, setChosen] = useState<string | null>(
    // Одно заведение — выбирать не из чего, но назвать его всё равно надо.
    card.venues.length === 1 ? (card.venues[0]?.tenantId ?? null) : null,
  )
  const venue = card.venues.find((item) => item.tenantId === chosen)
  const path = pathOf(action, card.guestId)

  const go = useMutation({
    mutationFn: async (tenantId: string) => {
      if (tenantId === session?.subject.tenantId) {
        setNetworkView('one')
        await navigate(path)
        return
      }
      await switchVenue(tenantId, path)
    },
  })

  return (
    <Sheet
      title={t(ACTIONS.find((item) => item.id === action)?.ask ?? 'networkGuest.ask.gift')}
      onClose={onClose}
    >
      <p className="page__subtitle">{t('networkGuest.askHint')}</p>
      <ul className="pick">
        {card.venues.map((item) => (
          <VenuePick
            key={item.tenantId}
            name={item.brandName}
            title={item.brandName}
            hint={`${String(item.visitsTotal)} ${tp('guests.visits', item.visitsTotal)}`}
            isOn={item.tenantId === chosen}
            disabled={go.isPending}
            onPick={() => {
              setChosen(item.tenantId)
            }}
          />
        ))}
      </ul>
      {go.isError ? (
        <p className="venue__error" role="alert">
          {t('venues.error')}
        </p>
      ) : null}
      <button
        className="button button--primary"
        type="button"
        disabled={venue === undefined || go.isPending}
        onClick={() => {
          if (venue !== undefined) {
            go.mutate(venue.tenantId)
          }
        }}
      >
        {venue === undefined
          ? t('networkGuest.choose')
          : fill(t('networkGuest.goOn'), { venue: venue.brandName })}
      </button>
    </Sheet>
  )
}
