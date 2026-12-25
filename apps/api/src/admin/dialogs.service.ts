import { Injectable, NotFoundException } from '@nestjs/common'
import { DIALOG_MESSAGES_PAGE } from '@positive/contracts'
import type {
  AdminDialogGuest,
  AdminDialogMessage,
  AdminDialogsList,
  AdminDialogsQuery,
  AdminDialogsUnread,
  AdminDialogThread,
  DialogAuthor,
  DialogChannel,
  DialogDelivery,
  DialogFailure,
  SendDialogMessageInput,
} from '@positive/contracts'

import { maskPhone } from '../common/pii/mask-phone'
import { TenantContext } from '../common/tenant/tenant-context'
import { AuditService, type AuditActorType } from '../core/audit.service'
import { PrismaService } from '../core/prisma.service'
import type { Prisma } from '../generated/prisma/client'
import { dialogPage } from '../identity/dialog-page'
import type { DialogMessageRow } from '../identity/dialog-page'
import { DialogService } from '../identity/dialog.service'
import { dialogRefused } from './dialog-refused'

/**
 * Переписка с гостями в бэк-офисе. docs/02, раздел 5.15.1 · docs/03, раздел 8.
 *
 * ТОЛЬКО СВОЕ ЗАВЕДЕНИЕ, даже в одной сети: переписка Kefir сотруднику ThaiNuki не видна —
 * держит контур базы. ТЕЛЕФОН — ПО РОЛИ, как в отзывах и списке гостей.
 */

type Tx = Prisma.TransactionClient

/** Отправка — секунды. Дольше — процесс остановили посередине, и дошло ли, не известно. */
const ABANDONED_MS = 2 * 60 * 1000

const NOT_FOUND = { error: { code: 'NOT_FOUND', message: 'Гость не найден' } }

@Injectable()
export class DialogsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dialogs: DialogService,
    private readonly audit: AuditService,
  ) {}

  async list(query: AdminDialogsQuery): Promise<AdminDialogsList> {
    const { tenantId, role } = TenantContext.getOrThrow()

    return this.prisma.forTenant(tenantId, async (tx) => {
      await this.dialogs.adoptMessages(tx)

      // Пустая — оболочка влитой карты (card-merge.service.ts): показывать в ней нечего.
      const own = { tenantId, messages: { some: {} } }
      const where: Prisma.GuestDialogWhereInput = {
        ...own,
        ...(query.filter === undefined
          ? {}
          : query.filter === 'waiting'
            ? { lastAuthor: 'GUEST' }
            : {
                messages: {
                  some: {
                    guestMessage: {
                      kind: query.filter === 'complaints' ? 'COMPLAINT' : 'SUGGESTION',
                    },
                  },
                },
              }),
      }

      const [rows, total, waiting] = await Promise.all([
        tx.guestDialog.findMany({
          where,
          orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
          skip: query.offset,
          take: query.limit,
          select: {
            guestId: true,
            lastAuthor: true,
            lastMessageAt: true,
            teamUnread: true,
            stoppedAt: true,
            messages: {
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: 1,
              select: { text: true, guestMessage: { select: { kind: true } } },
            },
          },
        }),
        tx.guestDialog.count({ where }),
        tx.guestDialog.count({ where: { ...own, lastAuthor: 'GUEST' } }),
      ])
      const guests = await this.guests(
        tx,
        tenantId,
        rows.map((row) => row.guestId),
        role === 'OWNER',
      )

      return {
        total,
        waiting,
        items: rows.map((row) => ({
          guest: guests.get(row.guestId) ?? unknownGuest(row.guestId),
          lastText: row.messages[0]?.text ?? '',
          lastAuthor: row.lastAuthor as DialogAuthor,
          lastKind: row.messages[0]?.guestMessage?.kind ?? null,
          lastMessageAt: row.lastMessageAt.toISOString(),
          unread: row.teamUnread,
          stopped: row.stoppedAt !== null,
        })),
      }
    })
  }

  async unread(): Promise<AdminDialogsUnread> {
    const { tenantId } = TenantContext.getOrThrow()

    return {
      unread: await this.prisma.forTenant(tenantId, async (tx) => {
        await this.dialogs.adoptMessages(tx)
        return tx.guestDialog.count({ where: { tenantId, teamUnread: { gt: 0 } } })
      }),
    }
  }

  /** Переписка с гостем. Ещё не писали — пустая, но с ответом, куда дойдёт сообщение. */
  async thread(guestId: string, before: string | undefined): Promise<AdminDialogThread> {
    const { tenantId, role } = TenantContext.getOrThrow()

    return this.prisma.forTenant(tenantId, async (tx) => {
      const reach = await this.dialogs.reach(tx, tenantId, guestId)

      if (reach === null) {
        // Гость другого заведения — 404: по ответу не должно быть видно, что он есть.
        throw new NotFoundException(NOT_FOUND)
      }

      const guests = await this.guests(tx, tenantId, [guestId], role === 'OWNER')
      const dialog = await tx.guestDialog.findFirst({
        where: { tenantId, guestId },
        select: { id: true },
      })
      const page =
        dialog === null
          ? { rows: [], hasMore: false }
          : await dialogPage(tx, dialog.id, DIALOG_MESSAGES_PAGE, before)
      const staff = await this.staffNames(tx, tenantId, page.rows)

      return {
        guest: guests.get(guestId) ?? unknownGuest(guestId),
        reach,
        hasMore: page.hasMore,
        messages: page.rows.map((row) => toMessage(row, staff)),
      }
    })
  }

  async send(
    guestId: string,
    input: SendDialogMessageInput,
    key: string,
  ): Promise<AdminDialogThread> {
    const { tenantId, actorId, role } = TenantContext.getOrThrow()

    const sent = await this.dialogs.send({
      tenantId,
      guestId,
      staffId: actorId,
      text: input.text,
      dedupeKey: `team:${key}`,
    })

    if (sent.refusal !== null) {
      throw dialogRefused(sent.refusal)
    }

    if (!sent.repeated) {
      await this.audit.write({
        action: 'GUEST_DIALOG_SENT',
        actorType: (role ?? 'OWNER') as AuditActorType,
        actorId,
        tenantId,
        entityType: 'Guest',
        entityId: guestId,
        newValue: { messageId: sent.messageId },
      })
    }

    return this.thread(guestId, undefined)
  }

  async read(guestId: string, upTo: string): Promise<void> {
    await this.dialogs.markRead(TenantContext.getOrThrow().tenantId, guestId, 'TEAM', upTo)
  }

  private async guests(
    tx: Tx,
    tenantId: string,
    guestIds: readonly string[],
    showFullPhone: boolean,
  ): Promise<Map<string, AdminDialogGuest>> {
    const ids = [...guestIds]
    const [guests, memberships] = await Promise.all([
      tx.guest.findMany({
        where: { id: { in: ids } },
        select: { id: true, displayName: true, phoneE164: true },
      }),
      tx.membership.findMany({
        where: { tenantId, guestId: { in: ids }, mergedIntoId: null },
        select: { id: true, guestId: true },
      }),
    ])
    const membershipOf = new Map(memberships.map((row) => [row.guestId, row.id]))

    return new Map(
      guests.map((guest) => [
        guest.id,
        {
          guestId: guest.id,
          membershipId: membershipOf.get(guest.id) ?? null,
          displayName: guest.displayName,
          phone: showFullPhone ? guest.phoneE164 : maskPhone(guest.phoneE164),
        },
      ]),
    )
  }

  private async staffNames(
    tx: Tx,
    tenantId: string,
    rows: readonly DialogMessageRow[],
  ): Promise<Map<string, string>> {
    const ids = [...new Set(rows.flatMap((row) => (row.staffId === null ? [] : [row.staffId])))]
    if (ids.length === 0) {
      return new Map()
    }
    const staff = await tx.staff.findMany({
      where: { tenantId, id: { in: ids } },
      select: { id: true, displayName: true },
    })
    return new Map(staff.map((row) => [row.id, row.displayName]))
  }
}

/** Гость вышел из программы, и его строка контуру заведения больше не видна. */
const unknownGuest = (guestId: string): AdminDialogGuest => ({
  guestId,
  membershipId: null,
  displayName: null,
  phone: null,
})

const toMessage = (
  row: DialogMessageRow,
  staff: ReadonlyMap<string, string>,
): AdminDialogMessage => {
  const abandoned =
    row.delivery === 'PENDING' && Date.now() - row.createdAt.getTime() > ABANDONED_MS

  return {
    id: row.id,
    author: row.author as DialogAuthor,
    staffName: row.staffId === null ? null : (staff.get(row.staffId) ?? null),
    text: row.text,
    kind: row.guestMessage?.kind ?? null,
    delivery: abandoned ? 'FAILED' : (row.delivery as DialogDelivery | null),
    channels: row.channels as DialogChannel[],
    failure: abandoned ? 'ERROR' : (row.failure as DialogFailure | null),
    createdAt: row.createdAt.toISOString(),
  }
}
