import { Injectable } from '@nestjs/common'
import type {
  AdminBroadcast,
  AdminBroadcastsList,
  AdminBroadcastsQuery,
  BroadcastPreview,
  BroadcastPreviewInput,
  CreateBroadcastInput,
} from '@positive/contracts'

import { TenantContext } from '../common/tenant/tenant-context'
import { AuditService, type AuditActorType } from '../core/audit.service'
import { PrismaService } from '../core/prisma.service'
import type { Prisma } from '../generated/prisma/client'
import { assertGiftUsable, parseGift } from './broadcast-gift.service'
import { GuestReachService, type Reach } from './guest-reach.service'

/**
 * Рассылки заведения. docs/02, раздел 5.4 · docs/03, раздел 5.
 *
 * АУДИТОРИЯ ФИКСИРУЕТСЯ ПРИ СОЗДАНИИ. Список получателей пишется в базу сразу,
 * и отправка идёт по нему, а не по фильтрам: иначе «нашли 759» и «ушло 743»
 * расходились бы каждый раз, когда за минуту между показом и отправкой гость
 * сменил статус или перестал спать.
 *
 * УСТАЛОСТЬ СЧИТАЕТСЯ ПО ФАКТУ ОТПРАВКИ, а не по числу рассылок: гость, попавший
 * в пять аудиторий, но получивший четыре сообщения, — это четыре сообщения.
 * Пропущенные по усталости строки в счёт не идут, иначе пропуск наказывал бы
 * гостя второй раз.
 *
 * ОТПРАВЛЯЕТ НЕ ЭТОТ СЕРВИС, А РАЗГРЕБАТЕЛЬ (broadcast-send.service.ts): запрос
 * владельца не должен ждать тысячу обращений к Telegram.
 */

/**
 * Что нужно сценарию сверх обычного создания.
 *
 * `onlyGuestIds` сужает аудиторию до тех, кому этот эпизод ещё не писали;
 * `afterCreate` пишет отметки эпизода в ТОЙ ЖЕ транзакции, что и рассылку:
 * рассылка без отметок повторилась бы завтра — вместе с подарком.
 */
export interface CreateOptions {
  readonly onlyGuestIds?: readonly string[]
  readonly afterCreate?: (tx: Prisma.TransactionClient, broadcastId: string) => Promise<void>
}

@Injectable()
export class BroadcastsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly guests: GuestReachService,
  ) {}

  /** Сколько нашлось и сколько из них реально получит сообщение. */
  async preview(input: BroadcastPreviewInput): Promise<BroadcastPreview> {
    const { tenantId } = TenantContext.getOrThrow()

    return this.prisma.forTenant(tenantId, async (tx) => {
      const reach = await this.guests.reach(tx, tenantId, input.audience)

      return countReach(reach)
    })
  }

  async create(input: CreateBroadcastInput): Promise<AdminBroadcast> {
    const { tenantId, actorId, role } = TenantContext.getOrThrow()

    return this.createFor(tenantId, actorId, (role ?? 'OWNER') as AuditActorType, input)
  }

  /**
   * То же создание, но с явным заведением — для того, у кого нет запроса
   * владельца за спиной: автоматических сценариев (automation-run.service.ts).
   *
   * Один путь создания на всех: снимок аудитории, ограничение усталости и учёт
   * доставки должны работать одинаково, кто бы ни нажал «отправить».
   */
  async createFor(
    tenantId: string,
    actorId: string | null,
    actorType: AuditActorType,
    input: CreateBroadcastInput,
    options: CreateOptions = {},
  ): Promise<AdminBroadcast> {
    // Прошедшее время означает «сейчас»: владелец нажал «отправить», а не «ждать».
    // Записываем честное «сейчас»: вчерашняя дата сочлась бы протухшей и не ушла.
    const sendAt = new Date(Math.max(Date.now(), Date.parse(input.sendAt ?? '') || 0))

    const row = await this.prisma.forTenant(tenantId, async (tx) => {
      await assertGiftUsable(tx, tenantId, input.gift)

      const reach = narrow(
        await this.guests.reach(tx, tenantId, input.audience),
        options.onlyGuestIds,
      )

      const broadcast = await tx.broadcast.create({
        data: {
          tenantId,
          title: input.title,
          text: input.text,
          audience: input.audience,
          ...(input.gift === undefined ? {} : { gift: input.gift }),
          sendAt,
          createdBy: actorId,
        },
        select: { id: true },
      })

      if (reach.memberships.length > 0) {
        await tx.broadcastRecipient.createMany({
          data: reach.memberships.map((membership) => ({
            tenantId,
            broadcastId: broadcast.id,
            guestId: membership.guestId,
            delivery: reach.tired.has(membership.guestId)
              ? ('SKIPPED_FATIGUE' as const)
              : reach.reachable.has(membership.guestId)
                ? ('PENDING' as const)
                : ('SKIPPED_NO_CHANNEL' as const),
          })),
          skipDuplicates: true,
        })
      }

      await options.afterCreate?.(tx, broadcast.id)

      return this.readOne(tx, tenantId, broadcast.id)
    })

    await this.audit.write({
      action: 'BROADCAST_CREATED',
      actorType,
      actorId,
      tenantId,
      entityType: 'Broadcast',
      entityId: row.id,
      newValue: { title: row.title, total: row.total, sendAt: row.sendAt, gift: row.gift },
    })

    return row
  }

  async list(query: AdminBroadcastsQuery): Promise<AdminBroadcastsList> {
    const { tenantId } = TenantContext.getOrThrow()

    return this.prisma.forTenant(tenantId, async (tx) => {
      const [rows, total] = await Promise.all([
        tx.broadcast.findMany({
          where: { tenantId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: query.offset,
          take: query.limit,
          select: { id: true },
        }),
        tx.broadcast.count({ where: { tenantId } }),
      ])

      const items = await Promise.all(rows.map((row) => this.readOne(tx, tenantId, row.id)))

      return { total, items }
    })
  }

  private async readOne(
    tx: Prisma.TransactionClient,
    tenantId: string,
    id: string,
  ): Promise<AdminBroadcast> {
    const row = await tx.broadcast.findFirstOrThrow({
      where: { id, tenantId },
      select: {
        id: true,
        title: true,
        text: true,
        audience: true,
        gift: true,
        status: true,
        sendAt: true,
        createdAt: true,
        createdBy: true,
        finishedAt: true,
        stopReason: true,
      },
    })

    const counts = await tx.broadcastRecipient.groupBy({
      by: ['delivery'],
      where: { tenantId, broadcastId: id },
      _count: { _all: true },
    })

    const gift = parseGift(row.gift)
    const gifted =
      gift === null
        ? 0
        : await tx.broadcastRecipient.count({
            where: { tenantId, broadcastId: id, giftAt: { not: null }, giftSkipped: false },
          })

    const of = (delivery: string): number =>
      counts.find((row) => row.delivery === delivery)?._count._all ?? 0

    const author =
      row.createdBy === null
        ? null
        : ((
            await tx.staff.findFirst({
              where: { id: row.createdBy, tenantId },
              select: { displayName: true },
            })
          )?.displayName ?? null)

    return {
      id: row.id,
      title: row.title,
      text: row.text,
      audience: (row.audience ?? {}) as AdminBroadcast['audience'],
      status: row.status,
      sendAt: row.sendAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      finishedAt: row.finishedAt?.toISOString() ?? null,
      author,
      total: counts.reduce((sum, item) => sum + item._count._all, 0),
      sent: of('SENT'),
      failed: of('FAILED'),
      pending: of('PENDING'),
      stopReason: row.stopReason,
      tired: of('SKIPPED_FATIGUE'),
      unreachable: of('SKIPPED_NO_CHANNEL'),
      gift,
      gifted,
    }
  }
}

/** Сузить охват до заданных гостей — для сценария, которому важен эпизод. */
const narrow = (reach: Reach, onlyGuestIds: readonly string[] | undefined): Reach => {
  if (onlyGuestIds === undefined) {
    return reach
  }

  const allowed = new Set(onlyGuestIds)

  return {
    ...reach,
    memberships: reach.memberships.filter((membership) => allowed.has(membership.guestId)),
  }
}

/** Разложить охват на четыре числа предпросмотра. */
const countReach = (reach: Reach): BroadcastPreview => {
  let tired = 0
  let unreachable = 0
  let willReceive = 0

  for (const membership of reach.memberships) {
    if (reach.tired.has(membership.guestId)) {
      tired += 1
    } else if (reach.reachable.has(membership.guestId)) {
      willReceive += 1
    } else {
      unreachable += 1
    }
  }

  return { found: reach.memberships.length, willReceive, tired, unreachable }
}
