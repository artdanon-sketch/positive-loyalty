import type { VenueVisits, WalletMembership } from '@positive/contracts'

import type { TranslationKey } from '../i18n/dictionaries'

type T = (key: TranslationKey) => string

/**
 * Заведение без баллов — только карточка посещений (docs/02, раздел 3.13): ни суммы, ни
 * процентов, ни «Коплю / Трачу» у него не показываем. Сервер о карточке промолчал (старый) —
 * баллы есть.
 */
export const hasPoints = ({
  visits,
}: {
  readonly visits?: VenueVisits | null | undefined
}): boolean => visits?.withPoints !== false

/** Есть ли гостю что копить баллами. Заведений ещё нет — говорим как обычно. */
export const collectsPoints = (memberships: readonly WalletMembership[]): boolean =>
  memberships.length === 0 || memberships.some(hasPoints)

/** «5 из 9». */
export const visitsCount = (visits: { done: number; needed: number }, t: T): string =>
  t('visits.count')
    .replace('{done}', String(Math.min(visits.done, visits.needed)))
    .replace('{needed}', String(visits.needed))

/** «Каждое 10-е посещение — в подарок»; null — карточки нет или она выключена. */
export const visitsRule = (visits: VenueVisits | null | undefined, t: T): string | null =>
  visits?.isActive === true
    ? t('visits.rule')
        .replace('{next}', String(visits.needed + 1))
        .replace('{needed}', String(visits.needed))
    : null
