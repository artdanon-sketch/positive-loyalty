import type { OwnerNetworkAccess, OwnerVenue } from '@positive/contracts'
import { useQuery } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'

import { useAuth } from '../auth/auth-context'

/**
 * Что показывает программа владельца сети: все заведения сразу или одно (26.12.2026).
 *
 * «Все» — способ СМОТРЕТЬ, а не место, где работают: сессия всегда стоит в одном
 * заведении, и любое изменение уходит в него. Поэтому «Все» есть только на обзоре и
 * в гостях; остальные разделы у каждого заведения свои.
 *
 * Список заведений решает сервер (подтверждение POSik) и на каждый запрос сети
 * сверяет его заново — здесь только выбор вида, а не право.
 */

const VIEW_KEY = 'positive.admin.view'

const listeners = new Set<() => void>()
/** Приватный режим без localStorage: выбор живёт до перезагрузки. */
let memory: string | null = null

const read = (): string | null => {
  try {
    return window.localStorage.getItem(VIEW_KEY) ?? memory
  } catch {
    return memory
  }
}

/** `all` — вид по умолчанию: первый экран владельца сети про всю сеть. */
export const setNetworkView = (view: 'all' | 'one'): void => {
  memory = view
  try {
    window.localStorage.setItem(VIEW_KEY, view)
  } catch {
    // Останется в памяти.
  }
  listeners.forEach((notify) => {
    notify()
  })
}

const subscribe = (notify: () => void): (() => void) => {
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
  }
}

export interface NetworkState {
  /** Ещё не знаем, одно заведение у владельца или несколько. */
  readonly isPending: boolean
  readonly venues: readonly OwnerVenue[]
  /** Открыто несколько заведений: есть из чего выбирать. */
  readonly hasNetwork: boolean
  readonly showsAll: boolean
}

export function useNetwork(): NetworkState {
  const { authFetch, session } = useAuth()
  const isOwner = session?.subject.role === 'OWNER'
  const query = useQuery({
    queryKey: ['owner-venues'],
    queryFn: () => authFetch<OwnerVenue[]>('/auth/staff/venues'),
    enabled: isOwner,
  })
  const view = useSyncExternalStore(subscribe, read)
  const venues = query.data ?? []
  const hasNetwork = venues.length > 1

  return {
    // Список не пришёл с первого раза — показываем своё заведение, а не ждём повторов.
    isPending: isOwner && query.isPending && query.failureCount === 0,
    venues,
    hasNetwork,
    showsAll: hasNetwork && view !== 'one',
  }
}

/** До какого числа открыта сеть; `until: null` — вошли паролем, открыто одно заведение. */
export function useNetworkAccess(): UseQueryResult<OwnerNetworkAccess, Error> {
  const { authFetch, session } = useAuth()

  return useQuery({
    queryKey: ['owner-venues', 'access'],
    queryFn: () => authFetch<OwnerNetworkAccess>('/auth/staff/venues/access'),
    enabled: session?.subject.role === 'OWNER',
  })
}
