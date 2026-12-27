import type { GuestWallet } from '@positive/contracts'
import { z } from 'zod'

/**
 * Что показать без связи: балансы с прошлого раза и код для кассы, если он ещё живой.
 *
 * Только на этом телефоне и только до выхода: `forgetLastCard` зовёт сессия. Код живёт
 * минуты, поэтому хранится вместе со сроком и после него не показывается.
 *
 * ЗАПИСЬ — С ХОЗЯИНОМ. Ответ мог прийти, когда гость уже вышел или вошёл другой: такой не
 * пишем, иначе баланс и код прежнего гостя остались бы на телефоне.
 */
const KEY = 'positive.guest.lastCard'

const LastCard = z.object({
  owner: z.string(),
  at: z.number(),
  venues: z.array(
    z.object({
      name: z.string(),
      points: z.number(),
      /** Заведение без баллов: вместо них — отметки. */
      visits: z.object({ done: z.number(), needed: z.number() }).optional(),
    }),
  ),
  code: z.object({ value: z.string(), until: z.number() }).nullable(),
})

export type LastCard = z.infer<typeof LastCard>

export function readLastCard(now = Date.now()): LastCard | null {
  try {
    const card = LastCard.parse(JSON.parse(window.localStorage.getItem(KEY) ?? ''))

    return { ...card, code: card.code !== null && card.code.until > now ? card.code : null }
  } catch {
    return null
  }
}

let owner: string | null = null

/** Вошёл гость. Запись другого — стираем сразу. */
export function setLastCardOwner(guestId: string): void {
  owner = guestId
  const card = readLastCard()
  if (card !== null && card.owner !== guestId) {
    erase()
  }
}

/** Соседняя вкладка вышла: сохранённого входа больше нет — и писать нечего. */
const signedOut = (): boolean => window.localStorage.getItem('positive.guest.refresh') === null

/** Взять перед запросом: запишет ответ, только если гость всё ещё тот же. */
export function lastCardKeeper(): {
  readonly wallet: (wallet: GuestWallet) => void
  readonly code: (value: string, expiresIn: number) => void
} {
  const guest = owner

  const write = (change: Partial<LastCard>): void => {
    try {
      if (guest === null || guest !== owner || signedOut()) {
        return
      }
      const card = readLastCard() ?? { owner: guest, at: Date.now(), venues: [], code: null }
      window.localStorage.setItem(KEY, JSON.stringify({ ...card, ...change }))
    } catch {
      // Память закрыта — без связи покажем картинку без балансов.
    }
  }

  return {
    wallet: (wallet) => {
      write({
        at: Date.now(),
        venues: wallet.memberships.map(({ brandName, points, visits }) => ({
          name: brandName,
          points,
          ...(visits?.withPoints === false
            ? { visits: { done: visits.done, needed: visits.needed } }
            : {}),
        })),
      })
    },
    code: (value, expiresIn) => {
      write({ code: { value, until: Date.now() + expiresIn * 1_000 } })
    },
  }
}

/** Гость вышел. */
export function forgetLastCard(): void {
  owner = null
  erase()
}

function erase(): void {
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    // Нечего было и помнить.
  }
}
