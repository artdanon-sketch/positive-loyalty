import { describe, expect, it } from 'vitest'

import { deliveryLabel, reachLabel } from './dialog-labels'

describe('Переписка: куда уйдёт и что стало', () => {
  it('ОТКАЗ ГОСТЯ ВАЖНЕЕ КАНАЛОВ', () => {
    expect(reachLabel({ refusal: 'STOPPED', telegram: 'READY', push: true })).toBe(
      'dialogs.refusal.STOPPED',
    )
  })

  it.each([
    ['READY', true, 'dialogs.reach.both'],
    ['READY', false, 'dialogs.reach.telegram'],
    ['BLOCKED', true, 'dialogs.reach.pushBlocked'],
    ['BLOCKED', false, 'dialogs.reach.appBlocked'],
    ['NONE', true, 'dialogs.reach.push'],
    ['NONE', false, 'dialogs.reach.app'],
  ] as const)('%s, уведомления %s — %s', (telegram, push, key) => {
    expect(reachLabel({ refusal: null, telegram, push })).toBe(key)
  })

  it('БОТ ЗАБЛОКИРОВАН — «НЕ ДОСТАВЛЕНО», А НЕ ТИШИНА', () => {
    expect(deliveryLabel({ delivery: 'FAILED', channels: [], failure: 'BOT_BLOCKED' })).toEqual({
      key: 'dialogs.delivery.blocked',
      bad: true,
    })
    expect(deliveryLabel({ delivery: 'SENT', channels: ['PUSH'], failure: 'BOT_BLOCKED' })).toEqual(
      { key: 'dialogs.delivery.pushBlocked', bad: false },
    )
    expect(deliveryLabel({ delivery: null, channels: [], failure: null })).toBeNull()
  })
})
