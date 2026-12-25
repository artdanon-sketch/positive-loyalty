import type { AdminDialogMessage, DialogReach, GuestMessageKind } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n'

/** Слова экрана «Переписка»: куда уйдёт сообщение и что с ним стало. docs/03, раздел 8. */

export const KIND_LABELS: Readonly<Record<GuestMessageKind, TranslationKey>> = {
  COMPLAINT: 'dialogs.kind.COMPLAINT',
  SUGGESTION: 'dialogs.kind.SUGGESTION',
}

const REFUSAL_LABELS: Readonly<Record<NonNullable<DialogReach['refusal']>, TranslationKey>> = {
  STOPPED: 'dialogs.refusal.STOPPED',
  LEFT: 'dialogs.refusal.LEFT',
  NO_APP: 'dialogs.refusal.NO_APP',
}

/** Куда уйдёт сообщение — или почему написать нельзя. */
export const reachLabel = ({ refusal, telegram, push }: DialogReach): TranslationKey => {
  if (refusal !== null) {
    return REFUSAL_LABELS[refusal]
  }
  if (telegram === 'READY') {
    return push ? 'dialogs.reach.both' : 'dialogs.reach.telegram'
  }
  if (telegram === 'BLOCKED') {
    return push ? 'dialogs.reach.pushBlocked' : 'dialogs.reach.appBlocked'
  }
  return push ? 'dialogs.reach.push' : 'dialogs.reach.app'
}

/** Что стало с сообщением заведения; null — писал гость. */
export const deliveryLabel = ({
  delivery,
  channels,
  failure,
}: Pick<AdminDialogMessage, 'delivery' | 'channels' | 'failure'>): {
  readonly key: TranslationKey
  readonly bad: boolean
} | null => {
  switch (delivery) {
    case null:
      return null
    case 'PENDING':
      return { key: 'dialogs.delivery.pending', bad: false }
    case 'IN_APP':
      return { key: 'dialogs.delivery.inApp', bad: false }
    case 'FAILED':
      return {
        key: failure === 'BOT_BLOCKED' ? 'dialogs.delivery.blocked' : 'dialogs.delivery.error',
        bad: true,
      }
    case 'SENT':
      return {
        key: channels.includes('TELEGRAM')
          ? channels.includes('PUSH')
            ? 'dialogs.delivery.both'
            : 'dialogs.delivery.telegram'
          : failure === 'BOT_BLOCKED'
            ? 'dialogs.delivery.pushBlocked'
            : 'dialogs.delivery.push',
        bad: false,
      }
  }
}
