import type { WalletMembership } from '@positive/contracts'
import { describe, expect, it } from 'vitest'

import { groupCards, otherSharedNames, sharedVenueNames } from './shared-points'

const card = (tenantId: string, sharedPoints?: string | null): WalletMembership => ({
  tenantId,
  brandName: tenantId,
  points: 100,
  visitsTotal: 0,
  lastVisitAt: null,
  isControlGroup: false,
  expiring: null,
  tier: null,
  nextTier: null,
  inviteReward: null,
  ...(sharedPoints === undefined ? {} : { sharedPoints }),
})
const ids = (cards: readonly WalletMembership[]) =>
  groupCards(cards).map((group) => [group.shared, group.memberships.map((m) => m.tenantId)])

describe('общие баллы сети', () => {
  it('заведения сети — одной группой на месте первого, остальные сами по себе', () => {
    expect(ids([card('Kefir', 'n'), card('Izba', null), card('Thainuki', 'n')])).toEqual([
      [true, ['Kefir', 'Thainuki']],
      [false, ['Izba']],
    ])
  })

  it('карта только в одном заведении сети — обычная плитка', () => {
    expect(ids([card('Kefir', 'n')])).toEqual([[false, ['Kefir']]])
    expect(sharedVenueNames([card('Kefir', 'n')], 'Kefir')).toBeNull()
  })

  it('старый сервер метки не шлёт — всё по-прежнему', () => {
    expect(ids([card('Kefir'), card('Thainuki')])).toEqual([
      [false, ['Kefir']],
      [false, ['Thainuki']],
    ])
  })

  it('названия — для подписи на карте', () => {
    const cards = [card('Kefir', 'n'), card('Thainuki', 'n'), card('Izba', null)]
    expect(sharedVenueNames(cards, 'Thainuki')).toBe('Kefir, Thainuki')
    expect(sharedVenueNames(cards, 'Izba')).toBeNull()
    expect(otherSharedNames(cards, 'Thainuki')).toBe('Kefir')
    expect(otherSharedNames(cards, 'Izba')).toBeNull()
  })
})
