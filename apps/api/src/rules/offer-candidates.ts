import { ENGINE_OFFER_TYPES, offerTitle } from '@positive/contracts'

import type { Prisma } from '../generated/prisma/client'

import type { OfferCandidate } from './rules-engine'

/** Столько запущенных акций касса разбирает на чеке. Больше у малого заведения не бывает. */
const OFFER_CANDIDATES_LIMIT = 50

export interface LiveOffer extends OfferCandidate {
  /** Тексты по языкам — как записаны. */
  readonly i18n: unknown
}

/** Запущенные акции заведения с числом уже выданных промокодов — всего и этому гостю. */
export const loadOfferCandidates = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
  guestId: string,
): Promise<LiveOffer[]> => {
  const offers = await tx.offer.findMany({
    where: { tenantId, status: 'LIVE', type: { in: [...ENGINE_OFFER_TYPES] } },
    orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    take: OFFER_CANDIDATES_LIMIT,
    select: {
      id: true,
      type: true,
      priority: true,
      stackable: true,
      audience: true,
      schedule: true,
      limits: true,
      reward: true,
      i18n: true,
    },
  })

  if (offers.length === 0) {
    return []
  }

  const ids = offers.map((offer) => offer.id)
  // Последовательно, а не Promise.all: запросы одной интерактивной транзакции
  // Prisma всё равно выстраивает в очередь.
  // VOID не считаем: отменённый чек гасит промокод и обязан освободить лимит,
  // иначе отмена «съедает» попытку гостя и следующий чек не выдаёт нового.
  const total = await tx.offerGrant.groupBy({
    by: ['offerId'],
    where: { tenantId, offerId: { in: ids }, state: { not: 'VOID' } },
    _count: { _all: true },
  })
  const toGuest = await tx.offerGrant.groupBy({
    by: ['offerId'],
    where: { tenantId, offerId: { in: ids }, guestId, state: { not: 'VOID' } },
    _count: { _all: true },
  })
  const count = (rows: typeof total, offerId: string): number =>
    rows.find((row) => row.offerId === offerId)?._count._all ?? 0

  return offers.map((offer) => ({
    id: offer.id,
    type: offer.type,
    priority: offer.priority,
    stackable: offer.stackable,
    title: offerTitle(offer.i18n, 'ru'),
    audience: offer.audience,
    schedule: offer.schedule,
    limits: offer.limits,
    reward: offer.reward,
    i18n: offer.i18n,
    issued: { total: count(total, offer.id), toGuest: count(toGuest, offer.id) },
  }))
}
