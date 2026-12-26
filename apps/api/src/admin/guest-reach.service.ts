import { Injectable } from '@nestjs/common'
import type { BroadcastAudience } from '@positive/contracts'

import { tiredGuests } from '../core/guest-fatigue'
import type { Prisma } from '../generated/prisma/client'
import { PushService } from '../identity/push.service'
import { GuestAudienceService } from './guest-audience.service'

export interface Reach {
  /** Участия, подходящие под фильтры. */
  readonly memberships: ReadonlyArray<{
    readonly id: string
    readonly guestId: string
    readonly isControlGroup: boolean
    readonly lastVisitAt: Date | null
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
 * ВЛИТОЙ КАРТЫ ЗДЕСЬ НЕТ: это пустая оболочка, а её гость уже есть под основной. С ней человек
 * получал бы два сообщения и два подарка. docs/02, раздел 1.3.3.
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
      where: { AND: [await this.audience.where(tx, tenantId, filters), { mergedIntoId: null }] },
      select: {
        id: true,
        guestId: true,
        isControlGroup: true,
        lastVisitAt: true,
      },
    })

    if (memberships.length === 0) {
      return { memberships, reachable: new Set(), tired: new Set() }
    }

    const guestIds = memberships.map((membership) => membership.guestId)

    const [identities, devices, venueChats, tired] = await Promise.all([
      tx.guestIdentity.findMany({
        where: { guestId: { in: guestIds }, provider: 'TELEGRAM' },
        select: { guestId: true },
      }),
      this.push.reachable(tx, guestIds),
      tx.venueBotChat.findMany({
        where: { tenantId, guestId: { in: guestIds }, blockedAt: null },
        select: { guestId: true },
      }),
      tiredGuests(tx, tenantId, guestIds),
    ])

    return {
      memberships,
      reachable: new Set([
        ...identities.map((identity) => identity.guestId),
        ...devices,
        ...venueChats.map((chat) => chat.guestId),
      ]),
      tired,
    }
  }
}
