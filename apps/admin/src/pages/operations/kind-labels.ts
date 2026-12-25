import type { GuestHistoryKind } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n'

/** Что это была за запись — словами. Одни и те же в журнале и в «Прямо сейчас» на обзоре. */
export const KIND_LABELS: Readonly<Record<GuestHistoryKind, TranslationKey>> = {
  PURCHASE: 'ops.kind.PURCHASE',
  POINTS_PAYMENT: 'ops.kind.POINTS_PAYMENT',
  REFUND: 'ops.kind.REFUND',
  GIFT_FOR_POINTS: 'ops.kind.GIFT_FOR_POINTS',
  GIFT_CANCELLED: 'ops.kind.GIFT_CANCELLED',
  WELCOME: 'ops.kind.WELCOME',
  REFERRAL_FRIEND: 'ops.kind.REFERRAL_FRIEND',
  REFERRAL_SHARE: 'ops.kind.REFERRAL_SHARE',
  REFERRAL_SHARE_VOID: 'ops.kind.REFERRAL_SHARE_VOID',
  REFERRAL_FRIEND_VOID: 'ops.kind.REFERRAL_FRIEND_VOID',
  POINTS_RETURNED: 'ops.kind.POINTS_RETURNED',
  BIRTHDAY: 'ops.kind.BIRTHDAY',
  BROADCAST_GIFT: 'ops.kind.BROADCAST_GIFT',
  GIFT: 'ops.kind.GIFT',
  MANUAL: 'ops.kind.MANUAL',
  EXPIRE: 'ops.kind.EXPIRE',
  OTHER: 'ops.kind.OTHER',
}

/** Вид записи, которого эта сборка ещё не знает, — просто «Операция». */
export const kindLabel = (kind: string): TranslationKey =>
  (KIND_LABELS as Partial<Record<string, TranslationKey>>)[kind] ?? KIND_LABELS.OTHER
