import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { GuestHistoryEntry } from '@positive/contracts'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { z } from 'zod'

import { useSession } from '../../shared/session/session-context'
import { fetchHistory } from './card-api'
import { WALLET_QUERY_KEY } from './hooks'

/**
 * Ждём оплату баллами после показанного кода. Владелец 26.12.2026: «после сканирования и
 * применения гость должен увидеть анимацию что гость получил скидку».
 *
 * СМОТРИМ В ИСТОРИЮ ОПЕРАЦИЙ, а не на баланс: он меняется и от сгорания, и от подарка, а
 * `POINTS_PAYMENT` появляется, только когда касса провела чек со списанием. Ждём, пока гость у
 * стойки, — от показа кода до двадцати минут.
 *
 * В ПАМЯТИ ТЕЛЕФОНА: пока кассир считает, экран гаснет, и страница может открыться заново.
 */
const KEY = 'positive.guest.discountWatch'
const WATCH_MS = 20 * 60_000
/** Первые минуты гость смотрит на экран; дальше — реже. */
const EAGER_MS = 5 * 60_000
const EAGER_POLL_MS = 5_000
const CALM_POLL_MS = 15_000

const Watch = z.object({
  id: z.string(),
  /** Телефон бывает один на двоих: чужая скидка — не повод для поздравления. */
  owner: z.string(),
  shownAt: z.number(),
  /** Оплаты баллами, которые были до показа кода; null — ещё не спросили. */
  seen: z.array(z.string()).nullable(),
})

type Watch = z.infer<typeof Watch>

const listeners = new Set<() => void>()

const read = (): string | null => {
  try {
    return window.localStorage.getItem(KEY)
  } catch {
    return null
  }
}

const parse = (raw: string | null): Watch | null => {
  try {
    return Watch.parse(JSON.parse(raw ?? ''))
  } catch {
    return null
  }
}

const write = (watch: Watch | null): void => {
  try {
    if (watch === null) {
      window.localStorage.removeItem(KEY)
    } else {
      window.localStorage.setItem(KEY, JSON.stringify(watch))
    }
  } catch {
    // Память закрыта — скидка всё равно видна в истории, не будет только анимации.
  }
  listeners.forEach((listener) => {
    listener()
  })
}

const alive = (watch: Watch): boolean => Date.now() - watch.shownAt < WATCH_MS

/** Гость показал код. Уже ждём — ждём дальше: оплата могла пройти между двумя показами. */
export function watchDiscount(owner: string): void {
  const known = parse(read())
  const same = known !== null && known.owner === owner && alive(known)

  write({
    id: same ? known.id : `${owner}:${String(Date.now())}`,
    owner,
    shownAt: Date.now(),
    seen: same ? known.seen : null,
  })
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Скидка, которую гость ещё не видел, и «видел». */
export function useNewDiscount(): {
  readonly discount: GuestHistoryEntry | null
  readonly dismiss: () => void
} {
  const { authGet, session } = useSession()
  const queryClient = useQueryClient()
  const raw = useSyncExternalStore(subscribe, read)
  const watch = useMemo(() => parse(raw), [raw])
  const owner = session?.guest.id
  const mine = watch !== null && watch.owner === owner

  const { data } = useQuery({
    queryKey: ['guest', 'discount-watch', watch?.id],
    queryFn: async (): Promise<GuestHistoryEntry | null> => {
      const { items } = await fetchHistory(authGet, 0, { group: 'PURCHASES' })
      const paid = items.filter((entry) => entry.kind === 'POINTS_PAYMENT')
      // Перечитываем: пока шёл ответ, код могли показать снова.
      const now = parse(read())
      if (now === null || now.owner !== owner) {
        return null
      }
      const { seen } = now
      if (seen === null) {
        write({ ...now, seen: paid.map((entry) => entry.id) })
        return null
      }
      return paid.find((entry) => !seen.includes(entry.id)) ?? null
    },
    enabled: () => mine && alive(watch),
    refetchInterval: ({ state }) => {
      if (!mine || state.data != null || !alive(watch)) {
        return false
      }
      return Date.now() - watch.shownAt < EAGER_MS ? EAGER_POLL_MS : CALM_POLL_MS
    },
    // Разблокировал телефон — оплата могла пройти, пока он лежал.
    refetchOnWindowFocus: ({ state }) => state.data == null,
    staleTime: 0,
  })
  const discount = mine ? (data ?? null) : null

  // Баллы на карте — уже новые, когда гость закроет поздравление.
  const id = discount?.id
  useEffect(() => {
    if (id !== undefined) {
      void queryClient.invalidateQueries({ queryKey: WALLET_QUERY_KEY })
    }
  }, [id, queryClient])

  return {
    discount,
    dismiss: () => {
      write(null)
    },
  }
}
