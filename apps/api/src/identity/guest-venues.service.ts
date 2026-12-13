import { Injectable, Logger } from '@nestjs/common'
import { ProgramConfig } from '@positive/contracts'
import type { DirectoryVenue, GuestVenueDirectory } from '@positive/contracts'

import { checkRates, earnedTier } from '../core/tiers'
import { PrismaService } from '../core/prisma.service'
import { welcomeOffer } from '../core/welcome-offer'

import { currentGuestId } from './current-guest'

/**
 * Список заведений в приложении гостя. docs/02, раздел 2.4.
 *
 * ТОЛЬКО С СОГЛАСИЯ ЗАВЕДЕНИЯ. В списке — заведения, включившие показ
 * (`settings.directory.listed`, по умолчанию выключено). Список общий на всю сеть,
 * и чужое заведение без согласия в нём не появляется.
 *
 * ЧИТАЕТ ФУНКЦИЯ БАЗЫ, А НЕ ТАБЛИЦА. Политика guest_tenants отдаёт гостю только
 * заведения, где он уже участник, а списку нужны и остальные. Функция
 * `guest_venue_directory()` (миграция 20261214120000) отдаёт малую часть
 * настроек — ровно то, из чего здесь собирается карточка.
 *
 * СТАВКА — ВХОДНОГО СТАТУСА. Новичок живёт по нижней ступени лестницы (статус
 * без условий), а если лестницы нет — по базовой ставке. Это та же функция,
 * что считает чек на кассе: обещание в списке не разойдётся с первым чеком.
 */

interface DirectoryRow {
  readonly id: string
  readonly brandName: string
  readonly address: string | null
  readonly mode: string | null
  readonly baseEarnRate: unknown
  readonly tiers: unknown
  readonly welcomeBonus: unknown
  readonly joined: boolean
}

/** Новичок: ни оборота, ни визитов. Его статус — входной. */
const NEWCOMER = { tierId: null, tierManual: false, spentTotal: 0, visitsTotal: 0, referrals: 0 }

/** Ключи со значением null функция отдаёт, когда в настройках их нет: тогда — умолчание. */
const present = (row: DirectoryRow): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries({
      mode: row.mode,
      baseEarnRate: row.baseEarnRate,
      tiers: row.tiers,
      welcomeBonus: row.welcomeBonus,
    }).filter(([, value]) => value !== null),
  )

@Injectable()
export class GuestVenuesService {
  private readonly logger = new Logger(GuestVenuesService.name)

  constructor(private readonly prisma: PrismaService) {}

  async list(): Promise<GuestVenueDirectory> {
    const guestId = currentGuestId()

    const rows = await this.prisma.forGuest(
      guestId,
      async (tx) => tx.$queryRaw<DirectoryRow[]>`SELECT * FROM guest_venue_directory()`,
    )

    return { items: rows.flatMap((row) => this.toVenue(row)) }
  }

  private toVenue(row: DirectoryRow): DirectoryVenue[] {
    const config = ProgramConfig.safeParse(present(row))

    // Заведение с неразборчивыми настройками в список не попадает: обещать гостю
    // ставку, которую касса прочитать не может, хуже, чем промолчать.
    if (!config.success) {
      this.logger.warn(`Настройки заведения ${row.id} не проходят схему — в списке не показано`)
      return []
    }

    const { earnRate } = checkRates(config.data, earnedTier(config.data.tiers, NEWCOMER))

    return [
      {
        tenantId: row.id,
        brandName: row.brandName,
        address: row.address,
        mode: config.data.mode,
        earnRate,
        welcome: welcomeOffer(config.data.welcomeBonus),
        joined: row.joined,
      },
    ]
  }
}
