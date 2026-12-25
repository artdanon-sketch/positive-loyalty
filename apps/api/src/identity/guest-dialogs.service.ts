import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import { DIALOG_MESSAGES_PAGE } from '@positive/contracts'
import type {
  DialogAuthor,
  GuestDialogMessageView,
  GuestDialogs,
  GuestDialogThread,
  SendGuestDialogMessageInput,
} from '@positive/contracts'

import { PrismaService } from '../core/prisma.service'

import { currentGuestId } from './current-guest'
import { dialogPage } from './dialog-page'
import { DialogService } from './dialog.service'

/**
 * Переписки глазами гостя. docs/02, раздел 2.10.1.
 *
 * Кто именно из команды написал, гостю не говорим: пишет заведение. Читаем под гостевым
 * контуром — база отдаёт только его переписки; пишет DialogService.
 */

const VENUE_NOT_FOUND = {
  error: { code: 'VENUE_NOT_FOUND', message: 'Заведение не найдено' },
}

@Injectable()
export class GuestDialogsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dialogs: DialogService,
  ) {}

  async list(): Promise<GuestDialogs> {
    const guestId = currentGuestId()

    const rows = await this.prisma.forGuest(guestId, (tx) =>
      tx.guestDialog.findMany({
        where: { guestId },
        orderBy: { lastMessageAt: 'desc' },
        select: {
          tenantId: true,
          lastAuthor: true,
          lastMessageAt: true,
          guestUnread: true,
          tenant: { select: { brandName: true } },
          messages: {
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 1,
            select: { text: true },
          },
        },
      }),
    )

    return {
      items: rows.map((row) => ({
        tenantId: row.tenantId,
        venue: row.tenant.brandName,
        lastText: row.messages[0]?.text ?? '',
        lastAuthor: row.lastAuthor as DialogAuthor,
        lastMessageAt: row.lastMessageAt.toISOString(),
        unread: row.guestUnread,
      })),
    }
  }

  /** Переписка с заведением. Ещё не писали — пустая: гость может начать первым. */
  async thread(tenantId: string, before: string | undefined): Promise<GuestDialogThread> {
    const guestId = currentGuestId()

    return this.prisma.forGuest(guestId, async (tx) => {
      const [membership, dialog] = await Promise.all([
        tx.membership.findFirst({
          where: { tenantId, guestId, mergedIntoId: null },
          select: { tenant: { select: { brandName: true } } },
        }),
        tx.guestDialog.findFirst({
          where: { tenantId, guestId },
          select: { id: true, stoppedAt: true, tenant: { select: { brandName: true } } },
        }),
      ])
      const venue = dialog?.tenant.brandName ?? membership?.tenant.brandName

      if (venue === undefined) {
        throw new NotFoundException(VENUE_NOT_FOUND)
      }

      const page =
        dialog === null
          ? { rows: [], hasMore: false }
          : await dialogPage(tx, dialog.id, DIALOG_MESSAGES_PAGE, before)

      return {
        tenantId,
        venue,
        stopped: dialog !== null && dialog.stoppedAt !== null,
        hasMore: page.hasMore,
        messages: page.rows.map((row): GuestDialogMessageView => ({
          id: row.id,
          author: row.author as DialogAuthor,
          text: row.text,
          kind: row.guestMessage?.kind ?? null,
          createdAt: row.createdAt.toISOString(),
        })),
      }
    })
  }

  async send(tenantId: string, input: SendGuestDialogMessageInput): Promise<GuestDialogThread> {
    const guestId = currentGuestId()
    const result = await this.dialogs.receive({
      tenantId,
      guestId,
      text: input.text,
      dedupeKey: `app:${input.key}`,
    })

    if (result.refusal === 'NOT_MEMBER') {
      throw new NotFoundException(VENUE_NOT_FOUND)
    }
    if (result.refusal === 'LIMIT') {
      throw new HttpException(
        {
          error: {
            code: 'DIALOG_TOO_OFTEN',
            message: 'Слишком много сообщений подряд. Подождите десять минут',
          },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    return this.thread(tenantId, undefined)
  }

  async read(tenantId: string, upTo: string): Promise<void> {
    await this.dialogs.markRead(tenantId, currentGuestId(), 'GUEST', upTo)
  }

  async setStopped(tenantId: string, stopped: boolean): Promise<void> {
    if (!(await this.dialogs.setStopped(tenantId, currentGuestId(), stopped))) {
      throw new NotFoundException(VENUE_NOT_FOUND)
    }
  }
}
