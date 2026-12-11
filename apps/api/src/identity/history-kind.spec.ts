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

  it('отмена — по смыслу отменённого: возврат чека, «баллы вернулись», отмена подарка', () => {
    const reversal = (reversed: {
      type: 'EARN' | 'REDEEM' | 'GRANT'
      refType: LedgerRefType | null
      key?: string
    }) =>
      historyKind({
        type: 'REVERSAL',
        refType: reversed.refType,
        idempotencyKey: 'pos:void:x',
        reversed: {
          type: reversed.type,
          refType: reversed.refType,
          idempotencyKey: reversed.key ?? 'x',
        },
      })

    expect(reversal({ type: 'EARN', refType: 'receipt' })).toBe('REFUND')
    // Сорвавшаяся оплата на кассе — не возврат: баллы просто вернулись (ревью, Ж3).
    expect(reversal({ type: 'REDEEM', refType: 'receipt' })).toBe('POINTS_RETURNED')
    expect(reversal({ type: 'REDEEM', refType: 'catalog_item' })).toBe('GIFT_CANCELLED')
    expect(reversal({ type: 'GRANT', refType: 'referral', key: 'referral-share:m:r:1' })).toBe(
      'REFERRAL_SHARE_VOID',
    )
    expect(reversal({ type: 'GRANT', refType: 'referral', key: 'referral:m' })).toBe(
      'REFERRAL_FRIEND_VOID',
    )
    expect(historyKind({ type: 'REVERSAL', refType: null, idempotencyKey: 'x' })).toBe('OTHER')
    expect(kind('ADJUST', 'receipt')).toBe('REFUND')
  })

  it('подарок за баллы не путается с оплатой чека, правка вручную — без чека', () => {
    expect(kind('REDEEM', 'catalog_item')).toBe('GIFT_FOR_POINTS')
    expect(kind('REDEEM', 'receipt')).toBe('POINTS_PAYMENT')
    expect(kind('ADJUST', null)).toBe('MANUAL')
  })
})
