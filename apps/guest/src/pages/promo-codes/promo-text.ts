import type { GuestPromoCode } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n/dictionaries'
import type { Formatters } from '../../shared/i18n/i18n-context'

type T = (key: TranslationKey) => string

/** Дата дня заведения. Полдень — чтобы в другом поясе «31 января» не стало тридцатым. */
const day = (value: string, format: Formatters): string => format.date(`${value}T12:00:00`)

/** Что даёт код — заголовок карточки. */
export const promoBenefit = (item: GuestPromoCode, t: T, format: Formatters): string => {
  if (item.balance !== null) {
    return t('promoCodes.balance').replace('{left}', format.bahtShort(item.balance.left))
  }
  if (item.kind === 'pct') {
    return t('promoCodes.pct').replace('{percent}', format.percent(item.percent ?? 0))
  }
  if (item.kind === 'fixed') {
    return t('promoCodes.fixed').replace('{amount}', format.bahtShort(item.amount ?? 0))
  }
  if (item.kind === 'free') {
    return t('promoCodes.free')
  }
  const gift = item.gift?.over ?? item.gift?.under.join(' / ') ?? ''
  return gift === '' ? t('promoCodes.giftAny') : t('promoCodes.gift').replace('{gift}', gift)
}

/** Ограничение по виду заказа; сервер проверяет его сам, здесь — чтобы гость узнал заранее. */
const scope = (item: GuestPromoCode): TranslationKey | null => {
  if (item.scope === 'hall') return 'promoCodes.scope.hall'
  return item.scope === 'away' ? 'promoCodes.scope.away' : null
}

const place = (item: GuestPromoCode): TranslationKey | null => {
  const till = item.channels.includes('till')
  const site = item.channels.includes('site')
  if (till && site) return 'promoCodes.place.both'
  if (till) return 'promoCodes.place.till'
  return site ? 'promoCodes.place.site' : null
}

/** Условия — строками: гость читает их до кассы, а не узнаёт у неё. */
export const promoTerms = (item: GuestPromoCode, t: T, format: Formatters): string[] => {
  const where = place(item)
  const only = scope(item)
  const gift = item.gift
  return [
    only === null ? null : t(only),
    where === null ? null : t(where),
    item.balance === null
      ? null
      : t('promoCodes.balanceTotal').replace('{total}', format.bahtShort(item.balance.total)),
    item.balance?.perOrderMax == null
      ? null
      : t('promoCodes.perOrder').replace('{amount}', format.bahtShort(item.balance.perOrderMax)),
    item.minOrder > 0
      ? t('promoCodes.minOrder').replace('{amount}', format.bahtShort(item.minOrder))
      : null,
    gift !== null && gift.over !== null && gift.threshold > 0
      ? t('promoCodes.giftFrom').replace('{amount}', format.bahtShort(gift.threshold))
      : null,
    gift !== null && gift.over !== null && gift.threshold > 0 && gift.under.length > 0
      ? t('promoCodes.giftBelow').replace('{gift}', gift.under.join(' / '))
      : null,
    item.channels.includes('site') && item.freeDelivery && item.kind !== 'free'
      ? t('promoCodes.withDelivery')
      : null,
    item.firstOrderOnly ? t('promoCodes.firstOrder') : null,
    item.withPoints ? t('promoCodes.withPoints') : t('promoCodes.noPoints'),
  ].filter((line): line is string => line !== null)
}

/** Срок или причина, почему код больше не нужен. */
export const promoWhen = (item: GuestPromoCode, t: T, format: Formatters): string => {
  if (item.status === 'used') return t('promoCodes.status.used')
  if (item.status === 'ended') return t('promoCodes.status.ended')
  if (item.status === 'expired') {
    return t('promoCodes.status.expired').replace(
      '{date}',
      item.endsOn === null ? '' : day(item.endsOn, format),
    )
  }
  const until =
    item.endsOn === null
      ? t('promoCodes.forever')
      : t('promoCodes.until').replace('{date}', day(item.endsOn, format))
  return item.status === 'upcoming' && item.startsOn !== null
    ? `${t('promoCodes.from').replace('{date}', day(item.startsOn, format))} · ${until}`
    : until
}
