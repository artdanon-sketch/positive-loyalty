import type { GuestOrderView } from '@positive/contracts'
import { describe, expect, it } from 'vitest'

import { actionLabel, isActiveOrder, needsGuest, statusLabel } from './order-status'

const HOUR = 60 * 60 * 1000
const order = (patch: Partial<GuestOrderView> = {}): GuestOrderView => ({
  id: 'o',
  tenantId: 't',
  venue: 'Kefir',
  orderUrl: 'https://kefir.example',
  number: 412,
  status: 'COOKING',
  needsReply: false,
  paid: false,
  total: 69000,
  items: [],
  service: null,
  prepMinutes: null,
  placedAt: new Date().toISOString(),
  dueAt: null,
  ...patch,
})

describe('Заказ в работе', () => {
  it('выполненный, отменённый и забытый — нет; предзаказ на завтра — да', () => {
    expect(isActiveOrder(order())).toBe(true)
    expect(isActiveOrder(order({ status: 'DONE' }))).toBe(false)
    expect(isActiveOrder(order({ status: 'CANCELLED' }))).toBe(false)
    const threeDaysAgo = new Date(Date.now() - 72 * HOUR).toISOString()
    const tomorrow = new Date(Date.now() + 24 * HOUR).toISOString()
    expect(isActiveOrder(order({ placedAt: threeDaysAgo }))).toBe(false)
    expect(isActiveOrder(order({ placedAt: threeDaysAgo, dueAt: tomorrow }))).toBe(true)
  })
})

describe('Что сделать гостю', () => {
  it('ответить — важнее оплаты; оплаченное оплачивать не зовём', () => {
    expect(actionLabel(order({ status: 'PICK_PAY', needsReply: true }))).toBe('orders.reply')
    expect(actionLabel(order({ status: 'AWAIT_PAY' }))).toBe('orders.payNow')
    expect(actionLabel(order({ status: 'AWAIT_PAY', paid: true }))).toBe('orders.open')
    expect(needsGuest(order({ status: 'PICK_PAY' }))).toBe(true)
    expect(needsGuest(order())).toBe(false)
  })

  it('незнакомый статус — нейтрально, а не пусто', () => {
    expect(statusLabel('DRONE_LANDED')).toBe('orders.status.other')
  })
})
