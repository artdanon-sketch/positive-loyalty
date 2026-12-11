import type { GuestHistoryEntry, GuestHistoryKind, LedgerType } from '@positive/contracts'

import { formatBaht } from '../../shared/format/baht'

import type { Locale, TranslationKey } from '../../shared/i18n/dictionaries'

/**
 * Как показать одну строку истории. docs/02, раздел 2.11.
 *
 * ГОСТЮ НУЖНО «ЗА ЧТО», А НЕ «КАКОГО ТИПА ЗАПИСЬ». `EARN` и `REVERSAL` —
 * наши слова; человек ждёт «Покупка» и «Чек отменён». Поэтому перевод типа
 * в человеческое лежит отдельно и проверяется тестом: строка «ADJUST» на карте
 * гостя выглядит как сбой, даже когда всё работает.
 *
 * ЗНАК ВАЖНЕЕ ЦВЕТА. Списание отличается от начисления минусом, а не только
 * оттенком: оттенок не виден на солнце у стойки и не читается вслух.
 */

export const HISTORY_LABEL: Readonly<Record<LedgerType, TranslationKey>> = {
  EARN: 'history.kind.earn',
  REDEEM: 'history.kind.redeem',
  EXPIRE: 'history.kind.expire',
  ADJUST: 'history.kind.adjust',
  REVERSAL: 'history.kind.reversal',
  GRANT: 'history.kind.grant',
}

/**
 * Подпись по смыслу (круг 1, В6): приветственные и награда за друга — не один
 * «Подарок», возврат — «Возврат по чеку», а не «Чек отменён». Приходит с сервера
 * (`detail=1`); нет — значит старый сервер, остаётся подпись по типу.
 */
export const HISTORY_KIND_LABEL: Readonly<Record<GuestHistoryKind, TranslationKey>> = {
  PURCHASE: 'history.kind.earn',
  POINTS_PAYMENT: 'history.kind.redeem',
  REFUND: 'history.kind.refund',
  GIFT_FOR_POINTS: 'history.kind.giftForPoints',
  GIFT_CANCELLED: 'history.kind.giftCancelled',
  WELCOME: 'history.kind.welcome',
  REFERRAL_FRIEND: 'history.kind.referralFriend',
  REFERRAL_SHARE: 'history.kind.referralShare',
  REFERRAL_SHARE_VOID: 'history.kind.referralShareVoid',
  REFERRAL_FRIEND_VOID: 'history.kind.referralFriendVoid',
  POINTS_RETURNED: 'history.kind.pointsReturned',
  BIRTHDAY: 'history.kind.birthday',
  BROADCAST_GIFT: 'history.kind.broadcastGift',
  GIFT: 'history.kind.grant',
  MANUAL: 'history.kind.adjust',
  EXPIRE: 'history.kind.expire',
  OTHER: 'history.kind.cancelled',
}

/** Строка подписи: по смыслу, с названием подарка, если оно есть. */
export const historyLabel = (
  entry: GuestHistoryEntry,
  t: (key: TranslationKey) => string,
): string => {
  const label = t(
    entry.kind === undefined ? HISTORY_LABEL[entry.type] : HISTORY_KIND_LABEL[entry.kind],
  )
  return entry.note === undefined || entry.note === null ? label : `${label}: ${entry.note}`
}

/**
 * Баллы со знаком — в батах, как баланс над ними: «+39,50 ฿», «−25,00 ฿».
 * Голое «+3950» под балансом «39,50 ฿» читалось как другая валюта.
 * Ноль тоже бывает — у отмены без баллов.
 */
export const signedPoints = (points: number, locale: Locale = 'ru'): string => {
  if (points > 0) {
    return `+${formatBaht(points, locale)}`
  }

  // Минус берём типографский: дефис в этом месте читается как перенос.
  return points < 0 ? `−${formatBaht(Math.abs(points), locale)}` : formatBaht(0, locale)
}

/** Знак операции для оформления строки. */
export const historyTone = (entry: GuestHistoryEntry): 'up' | 'down' | 'flat' =>
  entry.points > 0 ? 'up' : entry.points < 0 ? 'down' : 'flat'
