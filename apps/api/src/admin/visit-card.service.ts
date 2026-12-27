import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { parseProgramConfig, VisitItem, withoutPointPromises } from '@positive/contracts'
import type {
  AdminVisitCard,
  VisitActivity,
  VisitCardSettings,
  VisitService,
  VisitServiceInput,
} from '@positive/contracts'

import { TenantContext } from '../common/tenant/tenant-context'
import { AuditService } from '../core/audit.service'
import { PrismaService } from '../core/prisma.service'
import type { Prisma } from '../generated/prisma/client'
import { canVoidMark, visitService, visitSettings } from '../core/visit-card.service'

const MAX_SERVICES = 200
const LIST = 100
const MONTH_MS = 30 * 24 * 60 * 60 * 1000

/** Баллы у гостей уже есть — «без баллов» спрятало бы их остаток и у гостя, и на кассе. */
const assertNoPoints = async (tx: Prisma.TransactionClient, tenantId: string): Promise<void> => {
  const { pointsNetworkId } = await tx.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { pointsNetworkId: true },
  })
  const holders = await tx.membership.count({ where: { tenantId, pointsBalance: { not: 0 } } })
  if (pointsNetworkId !== null || holders > 0) {
    throw new ConflictException({
      error: {
        code: 'VISIT_CARD_HAS_POINTS',
        message: 'У гостей уже есть баллы. Оставьте отметку «В заведении есть и баллы»',
      },
    })
  }
}

/** Карточка посещений глазами владельца. docs/02, раздел 3.13. Отметки — core/visit-card.service. */
@Injectable()
export class AdminVisitCardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async card(): Promise<AdminVisitCard> {
    const { tenantId } = TenantContext.getOrThrow()

    return this.prisma.forTenant(tenantId, async (tx) => {
      const card = await tx.visitCard.findUnique({ where: { tenantId } })
      const services = await tx.visitService.findMany({
        where: { tenantId },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      })
      return {
        card: card === null ? null : visitSettings(card),
        services: services.map(visitService),
      }
    })
  }

  async save(input: VisitCardSettings): Promise<AdminVisitCard> {
    const { tenantId, actorId } = TenantContext.getOrThrow()

    await this.prisma.forTenant(tenantId, async (tx) => {
      const before = await tx.visitCard.findUnique({ where: { tenantId } })
      if (!input.withPoints && before?.withPoints !== false) {
        await assertNoPoints(tx, tenantId)
        await this.dropPointPromises(tx, tenantId, actorId)
      }
      await tx.visitCard.upsert({
        where: { tenantId },
        create: { tenantId, ...input },
        update: input,
      })
      await this.audit.writeIn(tx, {
        action: 'VISIT_CARD_CHANGED',
        actorType: 'OWNER',
        actorId,
        tenantId,
        entityType: 'VisitCard',
        entityId: tenantId,
        oldValue: before === null ? null : visitSettings(before),
        newValue: input,
      })
    })

    return this.card()
  }

  /** Баллов больше нет — нет и обещаний о них. Прежние правила остаются в журнале действий. */
  private async dropPointPromises(
    tx: Prisma.TransactionClient,
    tenantId: string,
    actorId: string | null,
  ): Promise<void> {
    const { settings } = await tx.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { settings: true },
    })
    const before = parseProgramConfig(settings)
    const after = withoutPointPromises(before)
    await tx.tenant.update({
      where: { id: tenantId },
      data: { settings: { ...before, ...after } },
    })
    await this.audit.writeIn(tx, {
      action: 'PROGRAM_CONFIG_CHANGED',
      actorType: 'OWNER',
      actorId,
      tenantId,
      entityType: 'Tenant',
      entityId: tenantId,
      oldValue: Object.fromEntries(
        Object.keys(after).map((key) => [key, before[key as keyof typeof after]]),
      ),
      newValue: after,
    })
  }

  async create(input: VisitServiceInput): Promise<VisitService> {
    const { tenantId, actorId } = TenantContext.getOrThrow()

    return this.prisma.forTenant(tenantId, async (tx) => {
      if ((await tx.visitService.count({ where: { tenantId } })) >= MAX_SERVICES) {
        throw new BadRequestException({
          error: { code: 'TOO_MANY_SERVICES', message: `Услуг не больше ${MAX_SERVICES}` },
        })
      }
      const service = visitService(await tx.visitService.create({ data: { tenantId, ...input } }))
      await this.audit.writeIn(tx, {
        action: 'VISIT_CARD_CHANGED',
        actorType: 'OWNER',
        actorId,
        tenantId,
        entityType: 'VisitService',
        entityId: service.id,
        newValue: service,
      })
      return service
    })
  }

  async update(id: string, input: VisitServiceInput): Promise<VisitService> {
    const { tenantId, actorId } = TenantContext.getOrThrow()

    return this.prisma.forTenant(tenantId, async (tx) => {
      const before = await tx.visitService.findFirst({ where: { id, tenantId } })
      if (before === null) {
        throw new NotFoundException({
          error: { code: 'NOT_FOUND', message: 'Услуга не найдена' },
        })
      }
      const service = visitService(await tx.visitService.update({ where: { id }, data: input }))
      await this.audit.writeIn(tx, {
        action: 'VISIT_CARD_CHANGED',
        actorType: 'OWNER',
        actorId,
        tenantId,
        entityType: 'VisitService',
        entityId: id,
        oldValue: visitService(before),
        newValue: service,
      })
      return service
    })
  }

  async activity(): Promise<VisitActivity> {
    const { tenantId, actorId, role } = TenantContext.getOrThrow()
    const now = new Date()
    const person = { select: { id: true, displayName: true } }

    return this.prisma.forTenant(tenantId, async (tx) => {
      const marks30 = await tx.visitMark.count({
        where: {
          tenantId,
          voidedAt: null,
          createdAt: { gte: new Date(now.getTime() - MONTH_MS) },
        },
      })
      const giftsWaiting = await tx.visitGift.count({ where: { tenantId, state: 'ISSUED' } })
      const giftsGiven = await tx.visitGift.count({ where: { tenantId, state: 'REDEEMED' } })
      const guests = await tx.$queryRaw<
        Array<{
          guestId: string
          name: string | null
          done: number
          waiting: number
          lastAt: Date
        }>
      >`
        SELECT g."id" AS "guestId", g."displayName" AS "name",
               (count(*) FILTER (WHERE m."giftId" IS NULL))::int AS "done",
               (SELECT count(*)::int FROM "VisitGift" v
                 WHERE v."membershipId" = m."membershipId" AND v."state" = 'ISSUED') AS "waiting",
               max(m."createdAt") AS "lastAt"
        FROM "VisitMark" m JOIN "Guest" g ON g."id" = m."guestId"
        WHERE m."tenantId" = ${tenantId} AND m."voidedAt" IS NULL
        GROUP BY g."id", g."displayName", m."membershipId"
        ORDER BY "done" DESC, "lastAt" DESC
        LIMIT ${LIST}
      `
      const marks = await tx.visitMark.findMany({
        where: { tenantId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: LIST,
        include: { guest: person, gift: { select: { state: true } } },
      })
      const gifts = await tx.visitGift.findMany({
        where: { tenantId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: LIST,
        include: { guest: person },
      })
      const staffIds = [...marks.map((row) => row.staffId), ...gifts.map((row) => row.redeemedBy)]
      const staff = new Map(
        (
          await tx.staff.findMany({
            where: { tenantId, id: { in: staffIds.filter((id) => id !== null) } },
            select: { id: true, displayName: true },
          })
        ).map((row) => [row.id, row.displayName]),
      )
      const nameOf = (id: string | null): string | null => staff.get(id ?? '') ?? null

      return {
        marks30,
        giftsWaiting,
        giftsGiven,
        guests: guests.map((row) => ({
          guest: { guestId: row.guestId, name: row.name },
          done: row.done,
          giftsWaiting: row.waiting,
          lastAt: row.lastAt.toISOString(),
        })),
        marks: marks.map((row) => ({
          id: row.id,
          item: VisitItem.parse(row.item),
          at: row.createdAt.toISOString(),
          guest: { guestId: row.guest.id, name: row.guest.displayName },
          staff: nameOf(row.staffId),
          voidedAt: row.voidedAt?.toISOString() ?? null,
          canVoid:
            row.voidedAt === null &&
            row.gift?.state !== 'REDEEMED' &&
            canVoidMark(row, { tenantId, staffId: actorId, role }, now),
        })),
        gifts: gifts.map((row) => ({
          id: row.id,
          item: VisitItem.parse(row.item),
          issuedAt: row.createdAt.toISOString(),
          guest: { guestId: row.guest.id, name: row.guest.displayName },
          state: row.state as 'ISSUED' | 'REDEEMED' | 'VOID',
          redeemedAt: row.redeemedAt?.toISOString() ?? null,
          staff: nameOf(row.redeemedBy),
        })),
      }
    })
  }
}
