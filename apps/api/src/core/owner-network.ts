import { ForbiddenException } from '@nestjs/common'

import type { PrismaService } from './prisma.service'

/**
 * Заведения владельца сети — единственный вход к ним. docs/02, раздел 1.4.3.
 *
 * Все три аргумента — из подписанного токена. Спрашивается базу НА КАЖДЫЙ запрос:
 * отозвали доступ, отключили владельца или кассу, вышел срок — заведения нет сразу.
 * Вошёл паролем или PIN — человека POSitive в сессии нет, и сети тоже.
 */
export interface OwnerSession {
  readonly tenantId: string
  readonly staffId: string
  readonly posOwnerId: string | null
}

export interface NetworkVenue {
  readonly tenantId: string
  /** Строка владельца в этом заведении. */
  readonly staffId: string
  readonly brandName: string
}

export const ownerNetworkVenues = async (
  prisma: Pick<PrismaService, '$queryRaw'>,
  { tenantId, staffId, posOwnerId }: OwnerSession,
): Promise<NetworkVenue[]> =>
  posOwnerId === null
    ? []
    : prisma.$queryRaw<NetworkVenue[]>`
        SELECT * FROM owner_network_venues(${tenantId}::text, ${staffId}::text, ${posOwnerId}::text)
      `

/** Сеть нужна, а её нет: вход паролем, доступ отозван или истёк. */
export const ownerNetworkRequired = (): ForbiddenException =>
  new ForbiddenException({
    error: {
      code: 'OWNER_NETWORK_REQUIRED',
      message: 'Подтвердите в POSik, что вы владелец: пароль открывает одно заведение',
    },
  })
