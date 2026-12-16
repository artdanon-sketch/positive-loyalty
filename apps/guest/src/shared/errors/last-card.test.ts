import { beforeEach, describe, expect, it } from 'vitest'
import type { GuestWallet } from '@positive/contracts'

import { forgetLastCard, lastCardKeeper, readLastCard, setLastCardOwner } from './last-card'

const wallet = (points: number): GuestWallet =>
  ({ memberships: [{ brandName: 'Kefir', points }] }) as unknown as GuestWallet

beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem('positive.guest.refresh', 'token')
  setLastCardOwner('anna')
})

describe('Баланс и код без связи', () => {
  it('код показываем, только пока он живой', () => {
    const keep = lastCardKeeper()
    keep.wallet(wallet(24_000))
    keep.code('482173', 300)

    expect(readLastCard()).toMatchObject({ venues: [{ name: 'Kefir', points: 24_000 }] })
    expect(readLastCard()?.code?.value).toBe('482173')
    expect(readLastCard(Date.now() + 301_000)?.code).toBeNull()
  })

  it('ОТВЕТ ПРИШЁЛ ПОСЛЕ ВЫХОДА ИЛИ УЖЕ ДРУГОМУ ГОСТЮ — НЕ ЗАПИСЫВАЕТСЯ', () => {
    const late = lastCardKeeper()
    forgetLastCard()
    late.wallet(wallet(1))
    expect(readLastCard()).toBeNull()

    setLastCardOwner('boris')
    late.code('482173', 300)
    expect(readLastCard()).toBeNull()

    // Вышли в соседней вкладке.
    const other = lastCardKeeper()
    window.localStorage.removeItem('positive.guest.refresh')
    other.wallet(wallet(1))
    expect(readLastCard()).toBeNull()
  })

  it('вошёл другой — запись прежнего стёрта', () => {
    lastCardKeeper().code('482173', 300)
    setLastCardOwner('boris')
    expect(readLastCard()).toBeNull()
  })
})
