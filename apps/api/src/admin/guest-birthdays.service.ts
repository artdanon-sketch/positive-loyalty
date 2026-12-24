import { Injectable } from '@nestjs/common'
import type { AdminBirthday, AdminBirthdays } from '@positive/contracts'

import { maskPhone } from '../common/pii/mask-phone'
import { TenantContext } from '../common/tenant/tenant-context'
import { localDay } from '../common/time/local-day'
import { daysUntilBirthday } from '../core/birthday'
import { PrismaService } from '../core/prisma.service'
import { GuestAudienceService } from './guest-audience.service'

/** Сколько именинников показываем: дальше — фильтр «день рождения» в списке гостей. */
const SHOWN = 50

/**
 * Дата рождения для бэк-офиса. Полная — только владельцу, как и телефон: год рождения вместе
 * с именем — личные данные. Менеджеру — день и месяц: поздравить гостя этого хватает.
 */
export const birthdayView = (birthday: Date | null, role: string): AdminBirthday | null =>
  birthday === null
    ? null
    : {
        day: birthday.getUTCDate(),
        month: birthday.getUTCMonth() + 1,
        year: role === 'OWNER' ? birthday.getUTCFullYear() : null,
      }

/** «Ближайшие дни рождения». docs/02, раздел 5.2. Правила дат — те же, что у подарка и фильтра (core/birthday.ts). */
@Injectable()
export class GuestBirthdaysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audience: GuestAudienceService,
  ) {}

  async nearest(days: number, now: Date = new Date()): Promise<AdminBirthdays> {
    const { tenantId, role } = TenantContext.getOrThrow()

    return this.prisma.forTenant(tenantId, async (tx) => {
      const where = await this.audience.where(tx, tenantId, {}, now)
      const [tenant, guests, rows] = await Promise.all([
        tx.tenant.findFirst({ where: { id: tenantId }, select: { timezone: true } }),
        tx.membership.count({ where }),
        tx.membership.findMany({
          where: { AND: [where, { guest: { birthday: { not: null } } }] },
          select: {
            guestId: true,
            guest: { select: { displayName: true, phoneE164: true, birthday: true } },
          },
        }),
      ])
      const today = localDay(tenant?.timezone ?? 'Asia/Bangkok', now)
      const near = rows
        .flatMap(({ guestId, guest }) => {
          const birthday = birthdayView(guest.birthday, role ?? '')
          if (guest.birthday === null || birthday === null) return []
          const inDays = daysUntilBirthday(guest.birthday, today)
          if (inDays > days) return []
          return [
            {
              guestId,
              displayName: guest.displayName,
              phone: role === 'OWNER' ? guest.phoneE164 : maskPhone(guest.phoneE164),
              birthday,
              inDays,
            },
          ]
        })
        .sort((a, b) => a.inDays - b.inDays || a.guestId.localeCompare(b.guestId))

      return {
        items: near.slice(0, SHOWN),
        total: near.length,
        guests,
        withoutBirthday: guests - rows.length,
      }
    })
  }
}
