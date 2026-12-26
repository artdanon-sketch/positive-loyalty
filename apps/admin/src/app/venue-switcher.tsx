import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { filtersFromParams, hasFilters } from '../pages/guests/filters'
import { useNetworkOverview } from '../pages/overview/hooks'
import { usePosMe } from '../pages/pos/hooks'
import { useAuth } from '../shared/auth/auth-context'
import { fill } from '../shared/format/fill'
import { useT, useTPlural } from '../shared/i18n'
import { setNetworkView, useNetwork, useNetworkAccess } from '../shared/network/use-network'
import { Sheet } from '../shared/ui/sheet'
import { VenueMark, VenuePick } from '../shared/ui/venue-pick'
import { sectionOf } from './sections'
import { isNetworkPlace, isSurveys, useShowsAllHere } from './use-shows-all-here'

/**
 * Какое заведение открыто — и выбор для владельца (16 и 26.12.2026).
 *
 * Список решает сервер: заведения того же человека, подтверждённые POSik. Вошли
 * паролем — открыто одно, и вместо молчания здесь путь к остальным. Менеджеру список
 * даже не запрашивается: у него заведение одно.
 */
export function VenueSwitcher(): ReactElement {
  const { session } = useAuth()
  const me = usePosMe()
  const t = useT()
  const name = me.data?.venue ?? t('app.brand')

  return session?.subject.role === 'OWNER' ? <OwnerVenues name={name} /> : <VenueName name={name} />
}

function VenueName({ name }: { name: string }): ReactElement {
  return (
    <div className="venue">
      <VenueMark name={name} />
      <span className="venue__name">{name}</span>
    </div>
  )
}

function OwnerVenues({ name }: { name: string }): ReactElement {
  const t = useT()
  const { session } = useAuth()
  const { venues, hasNetwork } = useNetwork()
  const access = useNetworkAccess()
  const showsAll = useShowsAllHere()
  const [isOpen, setIsOpen] = useState(false)

  const own = venues.find((venue) => venue.tenantId === session?.subject.tenantId)
  const current = own?.brandName ?? name
  const isPassword = access.data?.until === null

  // Одно заведение и вход через POSik: выбирать не из чего и подтверждать нечего.
  if (!hasNetwork && !isPassword) {
    return <VenueName name={current} />
  }

  const close = (): void => {
    setIsOpen(false)
  }

  return (
    <>
      <button
        className="venue venue--choice"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => {
          setIsOpen(true)
        }}
      >
        <VenueMark name={showsAll ? null : current} />
        <span className="visually-hidden">{t('venues.label')}: </span>
        <span className="venue__name">{showsAll ? t('venues.all') : current}</span>
        <svg className="venue__arrow" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {isOpen ? (
        hasNetwork ? (
          <NetworkSheet onClose={close} />
        ) : (
          <PasswordSheet name={current} onClose={close} />
        )
      ) : null}
    </>
  )
}

/** Все заведения или одно — в одно нажатие. */
function NetworkSheet({ onClose }: { onClose: () => void }): ReactElement {
  const t = useT()
  const tp = useTPlural()
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const { session, switchVenue } = useAuth()
  const { venues } = useNetwork()
  const showsAll = useShowsAllHere()
  const today = useNetworkOverview('today')

  const change = useMutation({
    mutationFn: async (tenantId: string) => {
      // Начало раздела, а не точный адрес: карточка партнёра в другом заведении не найдётся.
      await switchVenue(
        tenantId,
        isSurveys(pathname, search)
          ? '/reviews?tab=surveys'
          : (sectionOf(pathname)?.pages[0]?.to ?? '/'),
      )
    },
  })

  const pickAll = (): void => {
    setNetworkView('all')
    onClose()
    if (!isNetworkPlace(pathname, search)) {
      void navigate('/')
    } else if (hasFilters(filtersFromParams(new URLSearchParams(search)))) {
      // Срез считается по одному заведению: с ним «все» не открылись бы.
      void navigate(pathname)
    }
  }

  const pickOne = (tenantId: string): void => {
    if (tenantId === session?.subject.tenantId) {
      setNetworkView('one')
      onClose()
      return
    }
    change.mutate(tenantId)
  }

  const guestsToday = (tenantId: string): string | null => {
    const guests = today.data?.venues.find((venue) => venue.tenantId === tenantId)?.totals.guests
    return guests === undefined
      ? null
      : fill(t('venues.today'), { guests: fill(tp('overview.guests', guests), { n: guests }) })
  }

  return (
    <Sheet title={t('venues.title')} onClose={onClose} anchored>
      <ul className="pick">
        <VenuePick
          name={null}
          title={t('venues.all')}
          hint={t('venues.allHint')}
          isOn={showsAll && !change.isPending}
          disabled={change.isPending}
          onPick={pickAll}
        />
        {venues.map((venue) => (
          <VenuePick
            key={venue.tenantId}
            name={venue.brandName}
            title={venue.brandName}
            hint={guestsToday(venue.tenantId)}
            isOn={
              change.isPending
                ? change.variables === venue.tenantId
                : !showsAll && venue.tenantId === session?.subject.tenantId
            }
            disabled={change.isPending}
            onPick={() => {
              pickOne(venue.tenantId)
            }}
          />
        ))}
      </ul>
      {change.isError ? (
        <p className="venue__error" role="alert">
          {t('venues.error')}
        </p>
      ) : null}
    </Sheet>
  )
}

/** Пароль открывает одно заведение: говорим об этом и ведём к остальным. */
function PasswordSheet({ name, onClose }: { name: string; onClose: () => void }): ReactElement {
  const t = useT()
  const navigate = useNavigate()

  return (
    <Sheet title={t('venues.titleOne')} onClose={onClose} anchored>
      <ul className="pick">
        <VenuePick name={name} title={name} hint={t('venues.openNow')} isOn onPick={onClose} />
      </ul>
      <p className="page__subtitle">{fill(t('venues.password'), { name })}</p>
      <button
        className="button button--primary"
        type="button"
        onClick={() => {
          void navigate('/connect')
        }}
      >
        {t('venues.connect')}
      </button>
    </Sheet>
  )
}
