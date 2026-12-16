import { Injectable, Logger } from '@nestjs/common'
import { orderUrlFrom, ProgramConfig, Tier, VenueVertical } from '@positive/contracts'
import type { DirectoryVenue, GuestVenueDirectory } from '@positive/contracts'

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
 * СТАВКА — ВХОДНОГО СТАТУСА. Новичок живёт по последнему открытому статусу без
 * условий (как `earnedTier` в core/tiers.ts), а если такого нет — по базовой
 * ставке. Статус выбирает функция базы: лестница целиком из неё не выходит.
 *
 * ОДНО ПРАВИЛО ДЛЯ СПИСКА И ДЛЯ ВСТУПЛЕНИЯ. «Вступить» без кода спрашивает ту же
 * функцию и тот же разбор (`find`), что и список: заведение, скрытое из списка
 * (выключен показ, закрыто, настройки не разбираются), без кода не принимает.
 *
 * АДРЕС «ЗАКАЗАТЬ» — ТОЛЬКО ПО `detail`. Строгая схема старых сборок приложения
 * (в APK — до обновления) поля `orderUrl` не знает; без `detail` ответ прежний.
 * Неразборчивая настройка заказа заведение из списка не убирает: без кнопки
 * «Заказать» оно по-прежнему годится, чтобы вступить.
 */

interface DirectoryRow {
  readonly id: string
  readonly brandName: string
  readonly address: string | null
  readonly mode: string | null
  readonly baseEarnRate: unknown
  /** earnRate входного статуса; null — входного статуса нет. */
  readonly entryRate: unknown
  readonly welcomeBonus: unknown
  readonly joined: boolean
  /** Настройка заказа (ключ `ordering`); null — ключа нет. Миграция 20261215180000. */
  readonly ordering?: unknown
  /** Вид заведения (Tenant.vertical). Миграция 20261216200000. */
  readonly vertical?: string | null
}

/** Ключи со значением null функция отдаёт, когда в настройках их нет: тогда — умолчание. */
const present = (row: DirectoryRow): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries({
      mode: row.mode,
      baseEarnRate: row.baseEarnRate,
      welcomeBonus: row.welcomeBonus,
    }).filter(([, value]) => value !== null),
  )

/** Вид заведения из функции базы; незнакомое или пустое — «другое». */
const VERTICAL_OR_OTHER = VenueVertical.catch('OTHER')
const parseVertical = (value: unknown): VenueVertical => VERTICAL_OR_OTHER.parse(value)

@Injectable()
export class GuestVenuesService {
  private readonly logger = new Logger(GuestVenuesService.name)

  constructor(private readonly prisma: PrismaService) {}

  async list(detail: 0 | 1 | 2 = 0): Promise<GuestVenueDirectory> {
    const rows = await this.prisma.forGuest(
      currentGuestId(),
      async (tx) => tx.$queryRaw<DirectoryRow[]>`SELECT * FROM guest_venue_directory()`,
    )

    return {
      items: rows.flatMap((row) => {
        const venue = this.toVenue(row)

        return venue === null
          ? []
          : [
              {
                ...venue,
                ...(detail >= 1 ? { orderUrl: orderUrlFrom(row.ordering) } : {}),
                // Только с 2: строгая схема сборок с detail=1 (APK 151) вида не знает.
                ...(detail === 2 ? { vertical: parseVertical(row.vertical) } : {}),
              },
            ]
      }),
    }
  }

  /** Одно заведение списка глазами гостя; null — в списке его нет. */
  async find(guestId: string, tenantId: string): Promise<DirectoryVenue | null> {
    const rows = await this.prisma.forGuest(
      guestId,
      async (tx) =>
        tx.$queryRaw<DirectoryRow[]>`SELECT * FROM guest_venue_directory() WHERE id = ${tenantId}`,
    )

    return rows[0] === undefined ? null : this.toVenue(rows[0])
  }

  private toVenue(row: DirectoryRow): DirectoryVenue | null {
    const config = ProgramConfig.safeParse(present(row))
    const entry = row.entryRate === null ? null : Tier.shape.earnRate.safeParse(row.entryRate)

    // Заведение с неразборчивыми настройками в список не попадает: обещать гостю
    // ставку, которую касса прочитать не может, хуже, чем промолчать.
    if (!config.success || entry?.success === false) {
      this.logger.warn(`Настройки заведения ${row.id} не проходят схему — в списке не показано`)
      return null
    }

    return {
      tenantId: row.id,
      brandName: row.brandName,
      address: row.address,
      mode: config.data.mode,
      earnRate: entry?.data ?? config.data.baseEarnRate,
      welcome: welcomeOffer(config.data.welcomeBonus),
      joined: row.joined,
    }
  }
}
