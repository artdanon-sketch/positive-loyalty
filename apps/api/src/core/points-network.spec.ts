import { describe, expect, it } from 'vitest'

import { guestNetworkPoints, pickSplitTarget, type NetworkMember } from './points-network'

const member = (patch: Partial<NetworkMember>): NetworkMember => ({
  tenantId: 'k',
  brandName: 'Kefir',
  membershipId: 'm-k',
  pointsBalance: 0,
  visitsTotal: 0,
  lastVisitAt: null,
  ...patch,
})

describe('Карта гостя в сети', () => {
  it('ЗАВЕДЕНИЯ СЕТИ ПОКАЗЫВАЮТ СУММУ, ОТДЕЛЬНОЕ — СВОЁ', () => {
    const points = guestNetworkPoints([
      { tenantId: 'k', pointsBalance: 300, pointsNetworkId: 'n' },
      { tenantId: 't', pointsBalance: -50, pointsNetworkId: 'n' },
      { tenantId: 'i', pointsBalance: 70, pointsNetworkId: null },
    ])

    expect(Object.fromEntries(points)).toEqual({ k: 250, t: 250, i: 70 })
  })
})

describe('Выключение сети: куда уходит баланс', () => {
  it('ТУДА, ГДЕ ГОСТЬ БЫЛ ПОСЛЕДНИМ', () => {
    const target = pickSplitTarget([
      member({ membershipId: 'a', lastVisitAt: new Date('2026-12-01'), pointsBalance: 900 }),
      member({ membershipId: 'b', lastVisitAt: new Date('2026-12-20'), pointsBalance: -100 }),
    ])
    expect(target?.membershipId).toBe('b')
  })

  it('визитов нигде не было — где больше баллов; пусто — некуда', () => {
    expect(
      pickSplitTarget([
        member({ membershipId: 'a', pointsBalance: 10 }),
        member({ membershipId: 'b', pointsBalance: 50 }),
      ])?.membershipId,
    ).toBe('b')
    expect(pickSplitTarget([])).toBeNull()
  })
})
