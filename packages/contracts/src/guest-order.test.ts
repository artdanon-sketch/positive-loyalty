import { describe, expect, it } from 'vitest'

import { GuestOrders, SiteOrderInput } from './guest-order.js'

const snapshot = {
  membershipId: '6f1c2b1e-5b0e-4c57-9d0e-0a3f5a1f7c11',
  number: 412,
  asOf: '2026-12-17T10:00:00.000Z',
  status: 'COOKING',
  needsReply: false,
  paid: true,
  total: 69000,
  items: [{ name: 'Борщ', qty: 2 }],
  service: 'DELIVERY',
  prepMinutes: 30,
  placedAt: '2026-12-17T16:50:00+07:00',
  dueAt: null,
  staffMessageAt: null,
}

describe('Снимок заказа от сайта', () => {
  it('принимается; лишнее поле, чужой статус и дробные деньги — нет', () => {
    expect(SiteOrderInput.safeParse(snapshot).success).toBe(true)
    expect(SiteOrderInput.safeParse({ ...snapshot, phone: '+66' }).success).toBe(false)
    expect(SiteOrderInput.safeParse({ ...snapshot, status: 'accepted' }).success).toBe(false)
    expect(SiteOrderInput.safeParse({ ...snapshot, total: 690.5 }).success).toBe(false)
  })
})

describe('Ответ гостю читают и старые сборки', () => {
  it('новое поле и незнакомый статус не роняют список', () => {
    const order = {
      id: 'a', tenantId: 'b', venue: 'Kefir', orderUrl: null, number: 1, status: 'ЧТО-ТО-НОВОЕ',
      needsReply: false, paid: false, total: 100, items: [], service: 'DRONE', prepMinutes: null,
      placedAt: snapshot.asOf, dueAt: null, tips: 5,
    } // prettier-ignore
    const parsed = GuestOrders.parse({ items: [order], hasMore: false, next: 1 })
    expect(parsed.items[0]?.status).toBe('ЧТО-ТО-НОВОЕ')
    expect(parsed.items[0]).not.toHaveProperty('tips')
  })
})
