import type { WalletMembership } from '@positive/contracts'

/**
 * «Единая сеть»: у нескольких заведений гостя один баланс. Владелец 24.12.2026 увидел 310,77
 * на двух плитках: «создается впечетление что отдельно на тайнуки и в кефире есть баллы».
 * Поэтому общая сумма показывается ОДИН раз, с названиями заведений.
 */
export interface CardGroup {
  /** Заведения с общим балансом — два и больше; иначе одно, со своими баллами. */
  readonly memberships: readonly WalletMembership[]
  readonly shared: boolean
}

const togetherWith = (
  all: readonly WalletMembership[],
  membership: WalletMembership,
): readonly WalletMembership[] =>
  membership.sharedPoints == null
    ? [membership]
    : all.filter((other) => other.sharedPoints === membership.sharedPoints)

/** Карты гостя группами, порядок — первого заведения группы. */
export const groupCards = (memberships: readonly WalletMembership[]): readonly CardGroup[] =>
  memberships.flatMap((membership) => {
    const together = togetherWith(memberships, membership)
    return together[0] === membership
      ? [{ memberships: together, shared: together.length > 1 }]
      : []
  })

/** «Thainuki» — с кем ещё у заведения один счёт, без него самого; null — баллы только его. */
export const otherSharedNames = (
  memberships: readonly WalletMembership[],
  tenantId: string,
): string | null => {
  const membership = memberships.find((item) => item.tenantId === tenantId)
  const others =
    membership === undefined
      ? []
      : togetherWith(memberships, membership).filter((item) => item !== membership)

  return others.length === 0 ? null : others.map((item) => item.brandName).join(', ')
}

/** «Kefir, Thainuki» — заведения, с которыми баллы общие, включая само; null — баллы свои. */
export const sharedVenueNames = (
  memberships: readonly WalletMembership[],
  tenantId: string,
): string | null => {
  const membership = memberships.find((item) => item.tenantId === tenantId)
  const together = membership === undefined ? [] : togetherWith(memberships, membership)

  return together.length > 1 ? together.map((item) => item.brandName).join(', ') : null
}
