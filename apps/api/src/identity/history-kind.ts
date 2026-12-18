import { isReceiptRef } from '@positive/contracts'
import type { GuestHistoryKind, LedgerRefType, LedgerType } from '@positive/contracts'

import { BIRTHDAY_KEY_PREFIX } from '../core/birthday.service'
import { WELCOME_KEY_PREFIX } from '../core/membership-rules.service'
import { REFERRAL_REWARD_KEY_PREFIX } from '../core/referral-shares'

/**
 * За что запись — по типу, `refType` и ключу идемпотентности. Круг 1, В6.
 *
 * Ключ здесь — единственный различитель там, где тип и `refType` совпадают:
 * приветственные баллы и подарок ко дню рождения — оба `GRANT` без `refType`,
 * награда за друга и доля с его покупок — оба `GRANT` с `referral`. Префиксы
 * берутся у тех, кто эти ключи строит, — чтобы не разъехались молча.
 */
export interface HistoryKindInput {
  readonly type: LedgerType
  readonly refType: LedgerRefType | null
  readonly idempotencyKey: string
  /** Для REVERSAL — отменённая запись: смысл отмены зависит от того, что отменили. */
  readonly reversed?: Omit<HistoryKindInput, 'reversed'> | null
}

/**
 * Отмена — по смыслу отменённого (ревью круга 1, Ж3). Отмена начисления — это
 * возврат чека, а отмена оплаты баллами — «баллы вернулись»: при сорвавшейся
 * оплате на кассе возврата не было, и «Возврат по чеку» был бы неправдой.
 */
const REVERSAL_OF: Partial<Record<GuestHistoryKind, GuestHistoryKind>> = {
  PURCHASE: 'REFUND',
  POINTS_PAYMENT: 'POINTS_RETURNED',
  GIFT_FOR_POINTS: 'GIFT_CANCELLED',
  REFERRAL_SHARE: 'REFERRAL_SHARE_VOID',
  REFERRAL_FRIEND: 'REFERRAL_FRIEND_VOID',
}

/** Запись журнала → вход `historyKind`; `reversed` — отменённая запись, если это отмена. */
type KindFields = Omit<HistoryKindInput, 'reversed'>

export const kindOf = (row: KindFields, reversed: KindFields | null): GuestHistoryKind =>
  historyKind({ ...row, reversed })

export const historyKind = ({
  type,
  refType,
  idempotencyKey,
  reversed,
}: HistoryKindInput): GuestHistoryKind => {
  switch (type) {
    case 'EARN':
      return 'PURCHASE'
    case 'EXPIRE':
      return 'EXPIRE'
    case 'REDEEM':
      return refType === 'catalog_item' ? 'GIFT_FOR_POINTS' : 'POINTS_PAYMENT'
    case 'ADJUST':
      // С чеком — частичный возврат (`refundTransaction`), без — правка в бэк-офисе.
      return isReceiptRef(refType) ? 'REFUND' : 'MANUAL'
    case 'REVERSAL':
      return (reversed ? REVERSAL_OF[historyKind(reversed)] : undefined) ?? 'OTHER'
    case 'GRANT':
      if (idempotencyKey.startsWith(WELCOME_KEY_PREFIX)) return 'WELCOME'
      if (idempotencyKey.startsWith(REFERRAL_REWARD_KEY_PREFIX)) return 'REFERRAL_FRIEND'
      if (refType === 'referral') return 'REFERRAL_SHARE'
      if (idempotencyKey.startsWith(BIRTHDAY_KEY_PREFIX)) return 'BIRTHDAY'
      return refType === 'promo' ? 'BROADCAST_GIFT' : 'GIFT'
  }
}
