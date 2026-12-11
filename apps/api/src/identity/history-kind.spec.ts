import { describe, expect, it } from 'vitest'

import type { LedgerRefType } from '@positive/contracts'

import { historyKind } from './history-kind'

/** Круг 1, В6: гостю нужно «за что», а не тип записи журнала. */
describe('historyKind', () => {
  const kind = (
    type: Parameters<typeof historyKind>[0]['type'],
    refType: LedgerRefType | null,
    key = 'x',
  ) => historyKind({ type, refType, idempotencyKey: key })

  it('приветственные и награда за друга — разные строки, хотя обе GRANT', () => {
    expect(kind('GRANT', null, 'welcome:m1')).toBe('WELCOME')
    expect(kind('GRANT', 'referral', 'referral:m2')).toBe('REFERRAL_FRIEND')
    expect(kind('GRANT', 'referral', 'referral-share:m2:r1:1')).toBe('REFERRAL_SHARE')
    expect(kind('GRANT', null, 'birthday:m1:2026')).toBe('BIRTHDAY')
    expect(kind('GRANT', 'promo', 'gift:b1:g1')).toBe('BROADCAST_GIFT')
  })

  it('возврат чека — «возврат», полный и частичный; отмена подарка — отдельно', () => {
    expect(kind('REVERSAL', 'receipt')).toBe('REFUND')
    expect(kind('ADJUST', 'receipt')).toBe('REFUND')
    expect(kind('REVERSAL', 'catalog_item')).toBe('GIFT_CANCELLED')
    expect(kind('REVERSAL', 'referral')).toBe('REFERRAL_SHARE_VOID')
  })

  it('подарок за баллы не путается с оплатой чека, правка вручную — без чека', () => {
    expect(kind('REDEEM', 'catalog_item')).toBe('GIFT_FOR_POINTS')
    expect(kind('REDEEM', 'receipt')).toBe('POINTS_PAYMENT')
    expect(kind('ADJUST', null)).toBe('MANUAL')
  })
})
