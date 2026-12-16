import type { GuestWallet } from '@positive/contracts'
import { z } from 'zod'

/**
 * Что показать без связи: балансы с прошлого раза и код для кассы, если он ещё живой.
 *
 * Только на этом телефоне и только до выхода: `forgetLastCard` зовёт сессия. Код живёт
 * минуты, поэтому хранится вместе со сроком и после него не показывается.
 */
const KEY = 'positive.guest.lastCard'

const LastCard = z.object({
  at: z.number(),
  venues: z.array(z.object({ name: z.string(), points: z.number() })),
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

function write(change: Partial<LastCard>): void {
  try {
    const card = readLastCard() ?? { at: Date.now(), venues: [], code: null }
    window.localStorage.setItem(KEY, JSON.stringify({ ...card, ...change }))
  } catch {
    // Память закрыта — без связи покажем картинку без балансов.
  }
}

export const keepWallet = (wallet: GuestWallet): void => {
  write({
    at: Date.now(),
    venues: wallet.memberships.map(({ brandName, points }) => ({ name: brandName, points })),
  })
}

export const keepCode = (value: string, expiresIn: number): void => {
  write({ code: { value, until: Date.now() + expiresIn * 1_000 } })
}

export function forgetLastCard(): void {
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    // Нечего было и помнить.
  }
}
