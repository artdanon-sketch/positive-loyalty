import { Injectable } from '@nestjs/common'
import { BROADCAST_FATIGUE_DAYS, BROADCAST_FATIGUE_LIMIT } from '@positive/contracts'
import type { BroadcastAudience } from '@positive/contracts'

import type { Prisma } from '../generated/prisma/client'
import { PushService } from '../identity/push.service'
import { GuestAudienceService } from './guest-audience.service'

const DAY_MS = 24 * 60 * 60 * 1000

export interface Reach {
  /** Участия, подходящие под фильтры. */
  readonly memberships: ReadonlyArray<{
    readonly id: string
    readonly guestId: string
    readonly isControlGroup: boolean
    readonly lastVisitAt: Date | null
    /** Карта влита в другую (слияние карт гостя). */
    readonly mergedIntoId: string | null
  }>
  /** Кому есть куда слать. */
  readonly reachable: ReadonlySet<string>
  /** Кто уже получил свои четыре сообщения за окно. */
  readonly tired: ReadonlySet<string>
}

/**
 * Кто попадает под фильтры, кому есть куда слать и кто устал — для рассылок и опросов.
 * docs/02, разделы 5.4 и 5.22.
 *
 * ТРИ КАНАЛА, И ДОСТАТОЧНО ЛЮБОГО: чат с ботом заведения, связанный Telegram или
 * уведомления в приложении.
 *
 * УСТАЛОСТЬ ОБЩАЯ: рассылки и опросы вместе. Свой счётчик у опросов стал бы обходом предела.
 *
 * Отдельные запросы вместо одного: каналы и сообщения живут в разных таблицах, и склеивать
 * их в один SQL значило бы написать то, что Prisma всё равно разберёт обратно.
 */
@Injectable()
export class GuestReachService {
  constructor(
    private readonly audience: GuestAudienceService,
    private readonly push: PushService,
  ) {}

  async reach(
    tx: Prisma.TransactionClient,
    tenantId: string,
    filters: BroadcastAudience,
  ): Promise<Reach> {
    const memberships = await tx.membership.findMany({
      where: await this.audience.where(tx, tenantId, filters),
      select: {
        id: true,
        guestId: true,
        isControlGroup: true,
        lastVisitAt: true,
        mergedIntoId: true,
      },
    })

    if (memberships.length === 0) {
      return { memberships, reachable: new Set(), tired: new Set() }
    }

    const guestIds = memberships.map((membership) => membership.guestId)
    const since = new Date(Date.now() - BROADCAST_FATIGUE_DAYS * DAY_MS)
    const recent = {
      where: { tenantId, guestId: { in: guestIds }, delivery: 'SENT', sentAt: { gte: since } },
      _count: { _all: true },
    } as const

    const [identities, devices, venueChats, broadcasts, surveys] = await Promise.all([
      tx.guestIdentity.findMany({
        where: { guestId: { in: guestIds }, provider: 'TELEGRAM' },
        select: { guestId: true },
      }),
      this.push.reachable(tx, guestIds),
      tx.venueBotChat.findMany({
        where: { tenantId, guestId: { in: guestIds }, blockedAt: null },
        select: { guestId: true },
      }),
      tx.broadcastRecipient.groupBy({ by: ['guestId'], ...recent }),
      tx.surveyRecipient.groupBy({ by: ['guestId'], ...recent }),
    ])

    const received = new Map<string, number>()
    for (const row of [...broadcasts, ...surveys]) {
      received.set(row.guestId, (received.get(row.guestId) ?? 0) + row._count._all)
    }

    return {
      memberships,
      reachable: new Set([
        ...identities.map((identity) => identity.guestId),
        ...devices,
        ...venueChats.map((chat) => chat.guestId),
      ]),
      tired: new Set(
        [...received]
          .filter(([, count]) => count >= BROADCAST_FATIGUE_LIMIT)
          .map(([guestId]) => guestId),
      ),
    }
  }
}
