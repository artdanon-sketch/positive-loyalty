import { randomUUID } from 'node:crypto'

import { Injectable, Logger } from '@nestjs/common'
import { orderUrlFrom, ProgramConfig, Tier, VenueVertical } from '@positive/contracts'
import type { DirectoryVenue, GuestVenueDirectory, VenueShowcase } from '@positive/contracts'

import { PrismaService } from '../core/prisma.service'
import { BRAND_SELECT, toVenueBrand } from '../core/venue-brand'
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

/** Экран входа открывают часто, а список меняется раз в недели. */
const SHOWCASE_MS = 5 * 60_000
const SHOWCASE_MAX = 6

@Injectable()
export class GuestVenuesService {
  private readonly logger = new Logger(GuestVenuesService.name)
  private shown: { readonly until: number; readonly value: Promise<VenueShowcase> } | null = null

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

  /**
   * Заведения на экране входа. Тот же список с согласия заведения, но до входа: гостя ещё
   * нет, поэтому спрашиваем от имени никого — «уже участник» у такого всегда «нет».
   */
  async showcase(now = Date.now()): Promise<VenueShowcase> {
    if (this.shown === null || now >= this.shown.until) {
      this.shown = { until: now + SHOWCASE_MS, value: this.loadShowcase() }
      // Неудачу не запоминаем: следующий гость спросит заново.
      this.shown.value.catch(() => {
        this.shown = null
      })
    }

    return this.shown.value
  }

  private async loadShowcase(): Promise<VenueShowcase> {
    const found = await this.prisma.forGuest(
      randomUUID(),
      async (tx) => tx.$queryRaw<DirectoryRow[]>`SELECT * FROM guest_venue_directory()`,
    )
    // То же правило, что у списка: с неразборчивыми настройками вступить нельзя — не зовём.
    const rows = found.filter((row) => this.toVenue(row) !== null)
    const brands = new Map(
      (
        await this.prisma.tenantBrand.findMany({
          where: { tenantId: { in: rows.map((row) => row.id) } },
          select: BRAND_SELECT,
        })
      ).map((row) => [row.tenantId, row]),
    )
    const items = rows.map((row) => ({
      tenantId: row.id,
      brandName: row.brandName,
      brand: toVenueBrand(brands.get(row.id)),
    }))

    return {
      items: [
        ...items.filter((item) => item.brand.logo !== null),
        ...items.filter((item) => item.brand.logo === null),
      ].slice(0, SHOWCASE_MAX),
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
