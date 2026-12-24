import { randomUUID } from 'node:crypto'

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common'
import type {
  DisablePointsNetworkResult,
  EnablePointsNetworkInput,
  PointsNetworkReport,
  PointsNetworkReportQuery,
  PointsNetworkState,
} from '@positive/contracts'

import { TenantContext } from '../common/tenant/tenant-context'
import { AuditService } from '../core/audit.service'
import { LedgerService } from '../core/ledger.service'
import { planNetworkSplit } from '../core/points-network'
import { PrismaService } from '../core/prisma.service'

/**
 * Настройка «Баллы: каждое заведение отдельно / единая сеть». docs/02, раздел 5.21.
 *
 * Решения владельца 23.12.2026: правила баллов общие на сеть (берутся из заведения, где
 * включили), подарок новичку один на сеть, балансы при включении складываются (переносить
 * нечего: баланс сети — сумма участий, core/points-network.ts), при выключении баланс уходит
 * в заведение последнего визита, отчёт по сети — без денег.
 *
 * Включать и выключать может только владелец, вошедший из POSik: только так известно,
 * какие заведения его (owner_network_venues). Остальные видят состояние.
 */

interface Owner {
  readonly tenantId: string
  readonly staffId: string
  readonly posOwnerId: string
}

const NOT_OWNER = {
  error: {
    code: 'POINTS_NETWORK_OWNER_ONLY',
    message: 'Включить единую сеть может владелец, вошедший из POSik',
  },
} as const

/** Отказы функций базы — по тексту исключения (RAISE EXCEPTION 'POINTS_NETWORK_…'). */
const DB_REFUSALS: Readonly<Record<string, { status: 400 | 403 | 409; message: string }>> = {
  POINTS_NETWORK_TOO_SMALL: { status: 400, message: 'В сети должно быть хотя бы два заведения' },
  POINTS_NETWORK_FOREIGN_VENUE: {
    status: 403,
    message: 'В списке есть заведение не этого владельца',
  },
  POINTS_NETWORK_ALREADY: { status: 409, message: 'Одно из заведений уже в единой сети' },
  POINTS_NETWORK_SCOPE: { status: 403, message: 'Сеть меняется из открытого заведения' },
}

const refusal = (error: unknown): Error | null => {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : ''
  const text = error instanceof Error ? `${error.message} ${cause}` : ''
  const code = Object.keys(DB_REFUSALS).find((key) => text.includes(key))
  if (code === undefined) {
    return null
  }
  const { status, message } = DB_REFUSALS[code] as { status: 400 | 403 | 409; message: string }
  const body = { error: { code, message } }
  return status === 400
    ? new BadRequestException(body)
    : status === 403
      ? new ForbiddenException(body)
      : new ConflictException(body)
}

@Injectable()
export class PointsNetworkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  private owner(): Owner | null {
    const { tenantId, actorId, role, posOwnerId } = TenantContext.getOrThrow()
    return role === 'OWNER' && actorId !== null && posOwnerId != null && posOwnerId !== ''
      ? { tenantId, staffId: actorId, posOwnerId }
      : null
  }

  async state(): Promise<PointsNetworkState> {
    const { tenantId } = TenantContext.getOrThrow()
    const owner = this.owner()

    const own =
      owner === null
        ? []
        : await this.prisma.$queryRaw<Array<{ tenantId: string; brandName: string }>>`
            SELECT "tenantId", "brandName"
            FROM owner_network_venues(${owner.tenantId}::text, ${owner.staffId}::text, ${owner.posOwnerId}::text)
          `

    return this.prisma.forTenant(tenantId, async (tx) => {
      const me = await tx.tenant.findFirstOrThrow({
        where: { id: tenantId },
        select: { brandName: true, pointsNetworkId: true },
      })
      const network = await tx.$queryRaw<Array<{ tenantId: string; brandName: string }>>`
        SELECT "tenantId", "brandName" FROM points_network_venues()
      `
      const enabled = me.pointsNetworkId !== null
      const inNetwork = new Set(network.map((row) => row.tenantId))

      const venues = enabled
        ? network.map((row) => ({ ...row, inNetwork: true }))
        : (own.length > 0 ? own : [{ tenantId, brandName: me.brandName }]).map((row) => ({
            tenantId: row.tenantId,
            brandName: row.brandName,
            inNetwork: inNetwork.has(row.tenantId),
          }))

      const plan = enabled ? await planNetworkSplit(tx) : []
      const moving = plan.filter((guest) => guest.moves.length > 0)

      return {
        enabled,
        canManage: owner !== null,
        venues,
        sharedGuests: plan.length,
        split: enabled
          ? {
              guests: moving.length,
              points: moving.reduce(
                (sum, guest) =>
                  sum +
                  guest.moves.reduce((acc, move) => acc + Math.abs(move.from.pointsBalance), 0),
                0,
              ),
            }
          : null,
      }
    })
  }

  async enable(input: EnablePointsNetworkInput): Promise<PointsNetworkState> {
    const owner = this.owner()
    if (owner === null) {
      throw new ForbiddenException(NOT_OWNER)
    }

    let networkId: string
    try {
      networkId = await this.prisma.forTenant(owner.tenantId, async (tx) => {
        const [row] = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT points_network_enable(
            ${owner.tenantId}::text, ${owner.staffId}::text, ${owner.posOwnerId}::text,
            ${[...new Set(input.tenantIds)]}::text[]
          ) AS id
        `
        if (row === undefined) {
          throw new Error('points_network_enable не вернула сеть')
        }
        return row.id
      })
    } catch (error) {
      throw refusal(error) ?? error
    }

    for (const venue of new Set(input.tenantIds)) {
      await this.audit.write({
        action: 'POINTS_NETWORK_ENABLED',
        actorType: 'OWNER',
        actorId: owner.staffId,
        tenantId: venue,
        entityType: 'Tenant',
        entityId: venue,
        newValue: { pointsNetworkId: networkId, venues: input.tenantIds, from: owner.tenantId },
      })
    }

    return this.state()
  }

  async disable(): Promise<DisablePointsNetworkResult> {
    const owner = this.owner()
    if (owner === null) {
      throw new ForbiddenException(NOT_OWNER)
    }

    const splitId = randomUUID()
    let result: { venues: string[]; guests: number; moved: number }
    try {
      result = await this.ledger.dissolveNetwork(
        { staffId: owner.staffId, posOwnerId: owner.posOwnerId, splitId },
        { tenantId: owner.tenantId },
      )
    } catch (error) {
      throw refusal(error) ?? error
    }

    for (const venue of result.venues) {
      await this.audit.write({
        action: 'POINTS_NETWORK_DISABLED',
        actorType: 'OWNER',
        actorId: owner.staffId,
        tenantId: venue,
        entityType: 'Tenant',
        entityId: venue,
        newValue: { splitId, guests: result.guests, points: result.moved, from: owner.tenantId },
      })
    }

    return { venues: result.venues.length, guests: result.guests, points: result.moved }
  }

  async report(query: PointsNetworkReportQuery): Promise<PointsNetworkReport> {
    const { tenantId } = TenantContext.getOrThrow()
    const from = new Date(`${query.from}T00:00:00.000Z`)
    const to = new Date(new Date(`${query.to}T00:00:00.000Z`).getTime() + 86_400_000)

    if (to <= from) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Конец периода раньше начала' },
      })
    }

    const rows = await this.prisma.forTenant(
      tenantId,
      async (tx) =>
        tx.$queryRaw<
          Array<{
            tenantId: string
            brandName: string
            earned: bigint
            redeemed: bigint
            outstanding: bigint
          }>
        >`SELECT * FROM points_network_report(${from}::timestamp(3), ${to}::timestamp(3))`,
    )

    return {
      from: query.from,
      to: query.to,
      rows: rows.map((row) => ({
        tenantId: row.tenantId,
        brandName: row.brandName,
        earned: Number(row.earned),
        redeemed: Number(row.redeemed),
        outstanding: Number(row.outstanding),
      })),
    }
  }
}
