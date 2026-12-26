import { BROADCAST_FATIGUE_DAYS, BROADCAST_FATIGUE_LIMIT } from '@positive/contracts'

import type { Prisma } from '../generated/prisma/client'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Кто уже получил от заведения свои четыре сообщения за окно. docs/02, разделы 5.4 и 5.22.
 *
 * УСТАЛОСТЬ ОБЩАЯ: рассылки и опросы вместе. Свой счётчик у опросов стал бы обходом предела.
 */
export const tiredGuests = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
  guestIds: string[],
  now = new Date(),
): Promise<Set<string>> => {
  const recent = {
    where: {
      tenantId,
      guestId: { in: guestIds },
      delivery: 'SENT',
      sentAt: { gte: new Date(now.getTime() - BROADCAST_FATIGUE_DAYS * DAY_MS) },
    },
    _count: { _all: true },
  } as const
  const [broadcasts, surveys] = await Promise.all([
    tx.broadcastRecipient.groupBy({ by: ['guestId'], ...recent }),
    tx.surveyRecipient.groupBy({ by: ['guestId'], ...recent }),
  ])

  const received = new Map<string, number>()
  for (const row of [...broadcasts, ...surveys]) {
    received.set(row.guestId, (received.get(row.guestId) ?? 0) + row._count._all)
  }
  return new Set(
    [...received]
      .filter(([, count]) => count >= BROADCAST_FATIGUE_LIMIT)
      .map(([guestId]) => guestId),
  )
}
