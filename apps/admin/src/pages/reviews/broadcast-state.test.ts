import { describe, expect, it } from 'vitest'

import { broadcastState } from './broadcast-state'

const item = (patch: Partial<Parameters<typeof broadcastState>[0]> = {}) => ({
  status: 'SENT' as const,
  sent: 5,
  failed: 0,
  stopReason: null,
  ...patch,
})

describe('Чем кончилась рассылка', () => {
  it('ушла, дошла не всем, не дошла никому, некому — четыре разных ответа', () => {
    expect(broadcastState(item()).label).toBe('broadcasts.state.sent')
    expect(broadcastState(item({ failed: 2 })).label).toBe('broadcasts.state.partly')
    expect(broadcastState(item({ sent: 0, failed: 2 })).label).toBe('broadcasts.state.failed')
    expect(broadcastState(item({ sent: 0 })).label).toBe('broadcasts.state.nobody')
  })

  it('остановленная говорит почему', () => {
    const stopped = item({ status: 'CANCELLED', sent: 0, stopReason: 'BEFORE_FIX' })
    expect(broadcastState(stopped)).toMatchObject({
      label: 'broadcasts.state.notSent',
      hint: 'broadcasts.stop.beforeFix',
    })
    expect(broadcastState({ ...stopped, sent: 3, stopReason: 'STALE' })).toMatchObject({
      label: 'broadcasts.state.stoppedHalfway',
      hint: 'broadcasts.stop.stale',
    })
  })
})
