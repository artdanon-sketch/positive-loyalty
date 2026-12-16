import type { AdminBroadcast } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n'

/**
 * Чем кончилась рассылка — одним словом для владельца. docs/02, раздел 5.4.2.
 *
 * До 16.12.2026 архив показывал только «доставлено 0 из 31», и это одинаково значило
 * «ещё идёт», «никому не дошло» и «не отправлялась вовсе».
 */
export interface BroadcastState {
  readonly label: TranslationKey
  readonly tone: 'good' | 'bad' | 'neutral'
  /** Что случилось и что делать. null — пояснять нечего. */
  readonly hint: TranslationKey | null
}

export function broadcastState(
  item: Pick<AdminBroadcast, 'status' | 'sent' | 'gifted' | 'failed' | 'stopReason'>,
): BroadcastState {
  switch (item.status) {
    case 'SCHEDULED':
      return { label: 'broadcasts.state.scheduled', tone: 'neutral', hint: null }
    case 'SENDING':
      return { label: 'broadcasts.state.sending', tone: 'neutral', hint: null }
    case 'CANCELLED':
      // Часть гостей уже получила сообщение или подарок: «отправьте заново» пришло бы им дважды.
      if (item.sent > 0 || item.gifted > 0) {
        return {
          label: 'broadcasts.state.stoppedHalfway',
          tone: 'bad',
          hint: 'broadcasts.stop.halfway',
        }
      }
      return {
        label: 'broadcasts.state.notSent',
        tone: 'bad',
        hint:
          item.stopReason === 'BEFORE_FIX' ? 'broadcasts.stop.beforeFix' : 'broadcasts.stop.stale',
      }
    case 'SENT':
      if (item.failed === 0) {
        return item.sent === 0
          ? { label: 'broadcasts.state.nobody', tone: 'neutral', hint: 'broadcasts.stop.nobody' }
          : { label: 'broadcasts.state.sent', tone: 'good', hint: null }
      }
      return item.sent === 0
        ? { label: 'broadcasts.state.failed', tone: 'bad', hint: 'broadcasts.stop.failed' }
        : { label: 'broadcasts.state.partly', tone: 'neutral', hint: 'broadcasts.stop.failed' }
  }
}
