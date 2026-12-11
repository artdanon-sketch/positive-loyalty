import type { GuestHistoryKind, LedgerType } from '@positive/contracts'

import { BIRTHDAY_KEY_PREFIX } from '../core/birthday.service'
import { welcomeKey } from '../core/membership-rules.service'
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
  readonly refType: string | null
  readonly idempotencyKey: string
}

const WELCOME_PREFIX = welcomeKey('')

export const historyKind = ({
  type,
  refType,
  idempotencyKey,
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
      return refType === 'receipt' ? 'REFUND' : 'MANUAL'
    case 'REVERSAL':
      if (refType === 'receipt') return 'REFUND'
      if (refType === 'catalog_item') return 'GIFT_CANCELLED'
      return refType === 'referral' ? 'REFERRAL_SHARE_VOID' : 'OTHER'
    case 'GRANT':
      if (idempotencyKey.startsWith(WELCOME_PREFIX)) return 'WELCOME'
      if (idempotencyKey.startsWith(REFERRAL_REWARD_KEY_PREFIX)) return 'REFERRAL_FRIEND'
      if (refType === 'referral') return 'REFERRAL_SHARE'
      if (idempotencyKey.startsWith(BIRTHDAY_KEY_PREFIX)) return 'BIRTHDAY'
      return refType === 'promo' ? 'BROADCAST_GIFT' : 'GIFT'
  }
}
