import type { PosPromoGuest } from '@positive/contracts'

import type { PrismaService } from './prisma.service'

/**
 * Гость глазами промокодов POSitive: он сам, слитые с ним карты, телефон и участия,
 * по которым касса узнаёт его чеки. Участия — только этого заведения и его сети
 * баллов: об остальных заведениях гостя касса узнавать не должна.
 */
export const promoGuestOf = async (
  prisma: PrismaService,
  guestId: string,
  tenantId: string,
): Promise<PosPromoGuest> =>
  prisma.forGuest(guestId, async (tx) => {
    const guest = await tx.guest.findFirst({ where: { id: guestId }, select: { phoneE164: true } })
    const merged = await tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT merged_guest_ids(${guestId}::text) AS id`
    const memberships = await tx.membership.findMany({
      where: { guestId },
      select: { id: true, tenantId: true, tenant: { select: { pointsNetworkId: true } } },
    })
    const network = memberships.find((row) => row.tenantId === tenantId)?.tenant.pointsNetworkId

    return {
      guestIds: [guestId, ...merged.map((row) => row.id)],
      membershipIds: memberships
        .filter(
          (row) =>
            row.tenantId === tenantId ||
            (network != null && row.tenant.pointsNetworkId === network),
        )
        .map((row) => row.id),
      phone: guest?.phoneE164 ?? null,
    }
  })
