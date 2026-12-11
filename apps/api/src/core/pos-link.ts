import type { Prisma } from '../generated/prisma/client'

/**
 * Живая связка с кассой POSitive — одно условие на всех: бэк-офис (флаг «касса
 * подключена»), кошелёк гостя (где показать код) и доставка событий кассе.
 * Отозванная связка — не связка, даже если флаг `isActive` не сняли.
 */
export const LIVE_POS_LINK = { isActive: true, revokedAt: null } as const

export const isPosLinked = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<boolean> =>
  (await tx.posLink.findFirst({ where: { tenantId, ...LIVE_POS_LINK }, select: { id: true } })) !==
  null
