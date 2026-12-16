import type { Prisma } from '../../generated/prisma/client'

/**
 * Сколько держится подтверждение «это владелец сети» без нового билета POSik.
 *
 * Отозвать доступ на стороне лояльности POSitive не может: сняли человека с
 * владельцев — просто перестают приходить билеты. Поэтому подтверждение срочное;
 * тридцать дней — столько же живёт refresh, чаще выгонять владельца незачем.
 */
const OWNER_ACCESS_DAYS = 30

export const ownerAccessUntil = (now = new Date()): Date =>
  new Date(now.getTime() + OWNER_ACCESS_DAYS * 24 * 60 * 60 * 1_000)

/** Действующий доступ этого владельца сети. То же условие — в `owner_network_venues`. */
export const liveOwnerAccess = (posUserId: string): Prisma.PosOwnerAccessListRelationFilter => ({
  some: { posUserId, revokedAt: null, expiresAt: { gt: new Date() } },
})
