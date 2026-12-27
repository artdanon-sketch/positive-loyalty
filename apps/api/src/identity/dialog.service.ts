import { randomUUID } from 'node:crypto'

import { Injectable, Logger } from '@nestjs/common'
import { DIALOG_GUEST_BURST_MAX, DIALOG_TEAM_UNANSWERED_MAX } from '@positive/contracts'
import type { DialogChannel, DialogReach } from '@positive/contracts'

import { PrismaService } from '../core/prisma.service'
import type { Prisma } from '../generated/prisma/client'

import { dialogTexts } from './dialog-texts'
import { GuestNotifierService, telegramRefusal } from './guest-notifier.service'
import type { TelegramReport } from './guest-notifier.service'
import { PushService } from './push.service'
import { botMark } from './shared-bots'
import { TelegramApiFactory } from './telegram-api.factory'
import { TelegramBotService } from './telegram-bot.service'

/**
 * Переписка заведения с одним гостем: одно место, где сообщение записывают. docs/02,
 * раздел 5.15.1. Владелец 25.12.2026: «смогу ли я написать или задать вопрос клиенту,
 * например через тот же бот».
 *
 * СНАЧАЛА ЗАПИСЬ, ПОТОМ ОТПРАВКА. Строка с ключом нажатия ложится в базу до обращения
 * к Telegram: повтор нажатия находит её и второго сообщения не шлёт. Процесс, убитый
 * посередине, оставит PENDING — экран покажет «не доставлено», а не тишину.
 *
 * ОТКАЗ ГОСТЯ ПРОВЕРЯЕТСЯ ЗДЕСЬ, в той же транзакции, что и запись: спрятанная кнопка —
 * вежливость, а не защита.
 *
 * ВСЁ ПИШЕТСЯ ПОД КОНТУРОМ ЗАВЕДЕНИЯ, и сообщения гостя тоже: гостевому контуру базы
 * переписка открыта только на чтение. Поэтому участие гостя проверяем явно.
 *
 * КАНАЛЫ — ВСЕ СРАЗУ, как у новостей о заказе (GuestNotifierService): это личное
 * сообщение, а не рассылка. Свой бот заведения — вместо общего. Заблокировал свой бот —
 * через общий НЕ обходим: это отказ именно этому заведению.
 */

type Tx = Prisma.TransactionClient

const DAY_MS = 24 * 60 * 60 * 1000
const BURST_MS = 10 * 60 * 1000

export interface TeamMessage {
  readonly tenantId: string
  readonly guestId: string
  readonly staffId: string | null
  readonly text: string
  readonly dedupeKey: string
  /** Ответ на одно обращение (прежний экран «Жалоб и предложений»), а не на все ждущие; null — ни на одно. */
  readonly answers?: string | null
  /** Куда ведёт кнопка. Нет — в саму переписку. */
  readonly opens?: 'promo-codes'
}

export type SendRefusal =
  'NOT_FOUND' | 'LEFT' | 'NO_APP' | 'STOPPED' | 'UNANSWERED_LIMIT' | 'KEY_REUSED'

export type SendResult =
  | { readonly refusal: SendRefusal }
  | { readonly refusal: null; readonly messageId: string; readonly repeated: boolean }

export interface GuestText {
  readonly tenantId: string
  readonly guestId: string
  readonly text: string
  readonly dedupeKey: string
}

export type ReceiveResult =
  | { readonly refusal: 'NOT_MEMBER' | 'LIMIT' }
  | {
      readonly refusal: null
      readonly messageId: string
      /** Говорить ли боту «передали»: на каждое слово подряд — нет. */
      readonly acknowledge: boolean
    }

interface DialogRow {
  id: string
  lastMessageAt: Date
  stoppedAt: Date | null
}

@Injectable()
export class DialogService {
  private readonly logger = new Logger(DialogService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifier: GuestNotifierService,
    private readonly push: PushService,
    private readonly shared: TelegramBotService,
    private readonly venueApi: TelegramApiFactory,
  ) {}

  /** Обращения, которых ещё нет в переписке, — туда. Под открытым контуром заведения. */
  async adoptMessages(tx: Tx): Promise<void> {
    await tx.$executeRaw`SELECT adopt_guest_messages()`
  }

  /** Дойдёт ли сообщение и куда. null — гостя в этом заведении никогда не было. */
  async reach(tx: Tx, tenantId: string, guestId: string): Promise<DialogReach | null> {
    const [membership, dialog, chat, bot, telegramId, devices, last] = await Promise.all([
      tx.membership.findFirst({
        where: { tenantId, guestId },
        select: { mergedIntoId: true },
      }),
      tx.guestDialog.findFirst({ where: { tenantId, guestId }, select: { stoppedAt: true } }),
      tx.venueBotChat.findFirst({ where: { tenantId, guestId }, select: { blockedAt: true } }),
      tx.venueBot.findFirst({ where: { tenantId, isActive: true }, select: { id: true } }),
      this.telegramId(tx, guestId),
      this.push.reachable(tx, [guestId]),
      // Последнее, что мы знаем о Telegram гостя: отказ бота или его собственное сообщение.
      tx.guestDialogMessage.findFirst({
        where: {
          tenantId,
          guestId,
          OR: [
            { author: 'TEAM', channels: { has: 'TELEGRAM' } },
            { author: 'TEAM', failure: 'BOT_BLOCKED' },
            { dedupeKey: { startsWith: 'tg:' } },
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { failure: true },
      }),
    ])

    if (membership === null && dialog === null) {
      return null
    }

    const own = bot === null ? null : chat
    const telegram =
      own !== null
        ? own.blockedAt === null
          ? 'READY'
          : 'BLOCKED'
        : telegramId === null || !this.shared.enabled
          ? 'NONE'
          : last?.failure === 'BOT_BLOCKED'
            ? 'BLOCKED'
            : 'READY'
    const push = devices.length > 0

    const refusal =
      membership === null || membership.mergedIntoId !== null
        ? 'LEFT'
        : dialog !== null && dialog.stoppedAt !== null
          ? 'STOPPED'
          : telegram === 'NONE' && !push && !(await this.everSignedIn(tx, guestId, telegramId))
            ? 'NO_APP'
            : null

    return { refusal, telegram, push }
  }

  /** Сообщение заведения гостю: запись, затем доставка. */
  async send(message: TeamMessage): Promise<SendResult> {
    const { tenantId, guestId } = message

    const written = await this.prisma.forTenant(tenantId, async (tx) => {
      // Сначала обращения: ответ, записанный в непереписанное обращение, перенёсся бы потом
      // вторым сообщением.
      await this.adoptMessages(tx)
      const reach = await this.reach(tx, tenantId, guestId)
      if (reach === null) {
        return { refusal: 'NOT_FOUND' as const }
      }
      // До `lock`: он завёл бы пустую переписку с тем, кому писать нельзя.
      if (reach.refusal === 'LEFT' || reach.refusal === 'NO_APP') {
        return { refusal: reach.refusal }
      }

      const dialog = await this.lock(tx, tenantId, guestId, 'TEAM')

      // Повтор нажатия — раньше отказов: на уже отправленное сообщение ответ один и тот же.
      const same = await tx.guestDialogMessage.findUnique({
        where: { dialogId_dedupeKey: { dialogId: dialog.id, dedupeKey: message.dedupeKey } },
        select: { id: true, text: true },
      })
      if (same !== null) {
        return same.text === message.text
          ? { refusal: null, messageId: same.id, repeated: true, first: false }
          : { refusal: 'KEY_REUSED' as const }
      }

      // Остановку читаем из запертой строки: гость мог нажать «Остановить» только что.
      if (dialog.stoppedAt !== null) {
        return { refusal: 'STOPPED' as const }
      }
      if (await this.unansweredLimit(tx, dialog.id)) {
        return { refusal: 'UNANSWERED_LIMIT' as const }
      }

      const first =
        (await tx.guestDialogMessage.count({
          where: { dialogId: dialog.id, author: 'TEAM', channels: { has: 'TELEGRAM' } },
        })) === 0

      const messageId = randomUUID()
      const createdAt = nextMoment(dialog.lastMessageAt)
      await tx.guestDialogMessage.create({
        data: {
          id: messageId,
          dialogId: dialog.id,
          tenantId,
          guestId,
          author: 'TEAM',
          staffId: message.staffId,
          text: message.text,
          dedupeKey: message.dedupeKey,
          delivery: 'PENDING',
          createdAt,
        },
      })
      await tx.guestDialog.update({
        where: { id: dialog.id },
        data: { lastMessageAt: createdAt, lastAuthor: 'TEAM', guestUnread: { increment: 1 } },
      })
      // Обращения, ждавшие ответа, отвечены: приложения прежних сборок показывают ответ
      // только под самим обращением, и лимит «три без ответа» считается по нему же.
      // Подаренный промокод жалобу не закрывает: `answers: null`.
      if (message.answers !== null) {
        await tx.guestMessage.updateMany({
          where: {
            tenantId,
            guestId,
            ...(message.answers === undefined ? { reply: null } : { id: message.answers }),
          },
          data: { reply: message.text, repliedAt: createdAt, repliedBy: message.staffId },
        })
      }

      return { refusal: null, messageId, repeated: false, first }
    })

    if (written.refusal !== null) {
      return { refusal: written.refusal }
    }

    if (!written.repeated) {
      await this.deliver(message, written.messageId, written.first)
    }

    return { refusal: null, messageId: written.messageId, repeated: written.repeated }
  }

  /** Сообщение гостя заведению — из приложения или от бота. */
  async receive({ tenantId, guestId, text, dedupeKey }: GuestText): Promise<ReceiveResult> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const membership = await tx.membership.findFirst({
        where: { tenantId, guestId, mergedIntoId: null },
        select: { id: true },
      })
      if (membership === null) {
        return { refusal: 'NOT_MEMBER' as const }
      }

      const dialog = await this.lock(tx, tenantId, guestId, 'GUEST')

      const same = await tx.guestDialogMessage.findUnique({
        where: { dialogId_dedupeKey: { dialogId: dialog.id, dedupeKey } },
        select: { id: true },
      })
      if (same !== null) {
        return { refusal: null, messageId: same.id, acknowledge: false }
      }

      const recent = await tx.guestDialogMessage.count({
        where: {
          dialogId: dialog.id,
          author: 'GUEST',
          createdAt: { gt: new Date(Date.now() - BURST_MS) },
        },
      })
      if (recent >= DIALOG_GUEST_BURST_MAX) {
        return { refusal: 'LIMIT' as const }
      }

      const previous = await tx.guestDialogMessage.findFirst({
        where: { dialogId: dialog.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { author: true, createdAt: true },
      })

      const messageId = randomUUID()
      const createdAt = nextMoment(dialog.lastMessageAt)
      await tx.guestDialogMessage.create({
        data: {
          id: messageId,
          dialogId: dialog.id,
          tenantId,
          guestId,
          author: 'GUEST',
          text,
          dedupeKey,
          createdAt,
        },
      })
      await tx.guestDialog.update({
        where: { id: dialog.id },
        data: {
          lastMessageAt: createdAt,
          lastAuthor: 'GUEST',
          teamUnread: { increment: 1 },
          // Отвечает — значит, прочёл. Написал сам после остановки — ждёт ответа.
          guestUnread: 0,
          stoppedAt: null,
        },
      })

      return {
        refusal: null,
        messageId,
        acknowledge:
          previous?.author !== 'GUEST' || Date.now() - previous.createdAt.getTime() > BURST_MS,
      }
    })
  }

  /** Остановить или вернуть переписку. false — останавливать нечего. */
  async setStopped(tenantId: string, guestId: string, stopped: boolean): Promise<boolean> {
    const { count } = await this.prisma.forTenant(tenantId, (tx) =>
      tx.guestDialog.updateMany({
        where: { tenantId, guestId },
        data: { stoppedAt: stopped ? new Date() : null },
      }),
    )
    return count > 0
  }

  /** Прочитано до сообщения `upTo`: пришедшее, пока экран рисовался, остаётся непрочитанным. */
  async markRead(
    tenantId: string,
    guestId: string,
    reader: 'TEAM' | 'GUEST',
    upTo: string,
  ): Promise<void> {
    await this.prisma.forTenant(tenantId, async (tx) => {
      const message = await tx.guestDialogMessage.findFirst({
        where: { id: upTo, tenantId, guestId },
        select: { dialogId: true, createdAt: true },
      })
      if (message === null) {
        return
      }

      await tx.$queryRaw`SELECT 1 FROM "GuestDialog" WHERE id = ${message.dialogId}::text FOR UPDATE`
      const later = await tx.guestDialogMessage.count({
        where: {
          dialogId: message.dialogId,
          author: reader === 'TEAM' ? 'GUEST' : 'TEAM',
          createdAt: { gt: message.createdAt },
        },
      })
      // Не больше, чем было: вторая вкладка со старым экраном не возвращает прочитанное.
      const column = reader === 'TEAM' ? 'teamUnread' : 'guestUnread'
      await tx.guestDialog.updateMany({
        where: { id: message.dialogId, tenantId, [column]: { gt: later } },
        data: { [column]: later },
      })
    })
  }

  /** Строка переписки под замком: порядок сообщений и пределы считаются по одному. */
  private async lock(
    tx: Tx,
    tenantId: string,
    guestId: string,
    author: 'TEAM' | 'GUEST',
  ): Promise<DialogRow> {
    await tx.$executeRaw`
      INSERT INTO "GuestDialog" ("id", "tenantId", "guestId", "lastMessageAt", "lastAuthor")
      VALUES (${randomUUID()}::text, ${tenantId}::text, ${guestId}::text, TIMESTAMP 'epoch', ${author}::text)
      ON CONFLICT ("tenantId", "guestId") DO NOTHING
    `
    const [row] = await tx.$queryRaw<DialogRow[]>`
      SELECT "id", "lastMessageAt", "stoppedAt" FROM "GuestDialog"
      WHERE "tenantId" = ${tenantId}::text AND "guestId" = ${guestId}::text
      FOR UPDATE
    `
    if (row === undefined) {
      throw new Error('Переписка не найдена сразу после записи')
    }
    return row
  }

  private async unansweredLimit(tx: Tx, dialogId: string): Promise<boolean> {
    const heard = await tx.guestDialogMessage.findFirst({
      where: { dialogId, author: 'GUEST' },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    })
    const dayAgo = new Date(Date.now() - DAY_MS)
    const unanswered = await tx.guestDialogMessage.count({
      where: {
        dialogId,
        author: 'TEAM',
        createdAt: { gt: heard !== null && heard.createdAt > dayAgo ? heard.createdAt : dayAgo },
      },
    })
    return unanswered >= DIALOG_TEAM_UNANSWERED_MAX
  }

  private async deliver(message: TeamMessage, messageId: string, first: boolean): Promise<void> {
    try {
      const report = await this.notify(message, first)
      const channels: DialogChannel[] = [
        ...(report.telegram.outcome === 'SENT' ? (['TELEGRAM'] as const) : []),
        ...(report.push === 'SENT' ? (['PUSH'] as const) : []),
      ]
      const failure = report.telegram.blocked
        ? 'BOT_BLOCKED'
        : report.telegram.failed || report.push === 'RETRY'
          ? 'ERROR'
          : null

      await this.prisma.forTenant(message.tenantId, (tx) =>
        tx.guestDialogMessage.updateMany({
          where: { id: messageId, tenantId: message.tenantId },
          data: {
            delivery: channels.length > 0 ? 'SENT' : failure === null ? 'IN_APP' : 'FAILED',
            channels,
            failure,
            telegramBot: report.telegram.outcome === 'SENT' ? report.bot : null,
            telegramMessageId: report.telegram.messageId,
          },
        }),
      )
    } catch (error) {
      // Сообщение уже в переписке; сбой доставки не повод отвечать «не отправлено» и
      // получить второе нажатие. Строка останется PENDING и станет «не доставлено».
      this.logger.warn(
        `Сообщение переписки ${messageId} не доставлено: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  private async notify(
    { tenantId, guestId, text, opens }: TeamMessage,
    first: boolean,
  ): Promise<{
    telegram: TelegramReport & { failed: boolean }
    push: 'SENT' | 'RETRY' | 'NO_CHANNEL'
    bot: string
  }> {
    const venue = await this.prisma.forTenant(tenantId, async (tx) => ({
      brandName: (
        await tx.tenant.findUniqueOrThrow({
          where: { id: tenantId },
          select: { brandName: true },
        })
      ).brandName,
      bot: await tx.venueBot.findFirst({
        where: { tenantId, isActive: true },
        select: { token: true },
      }),
      chat: await tx.venueBotChat.findFirst({
        where: { tenantId, guestId },
        select: { chatId: true, blockedAt: true },
      }),
    }))
    const guest = await this.prisma.forGuest(guestId, async (tx) => ({
      locale:
        (await tx.guest.findUnique({ where: { id: guestId }, select: { locale: true } }))?.locale ??
        'ru',
      telegramId: await this.telegramId(tx, guestId),
    }))

    const texts = dialogTexts(guest.locale)
    const hint = first ? `\n\n${texts.hint}` : ''
    const own = venue.bot === null || venue.chat === null ? null : { ...venue.bot, ...venue.chat }

    const [ownReport, report] = await Promise.all([
      own === null ? null : this.viaVenueBot(tenantId, own, `${text}${hint}`),
      this.notifier.report({
        guestId,
        chatId: own === null ? guest.telegramId : null,
        title: venue.brandName,
        text,
        telegramText: `${venue.brandName}:\n${text}${hint}`,
        path: opens === undefined ? `/messages/${tenantId}` : `/${opens}`,
        button: opens === undefined ? texts.open : texts.openCard,
      }),
    ])
    const telegram = ownReport ?? report.telegram
    // Чата с ботом нет вовсе — это не сбой; «chat not found» и обрыв сети — сбой.
    const tried = own !== null || (guest.telegramId !== null && this.shared.enabled)

    return {
      telegram: { ...telegram, failed: tried && telegram.outcome !== 'SENT' },
      push: report.push,
      bot: own === null ? botMark('SHARED', telegram.former === true) : 'VENUE',
    }
  }

  private async viaVenueBot(
    tenantId: string,
    own: { readonly token: string; readonly chatId: string; readonly blockedAt: Date | null },
    text: string,
  ): Promise<TelegramReport> {
    if (own.blockedAt !== null) {
      return { outcome: 'NO_CHANNEL', messageId: null, blocked: true }
    }

    try {
      const messageId = await this.venueApi.for(own.token).sendMessage(own.chatId, text)
      return { outcome: 'SENT', messageId, blocked: false }
    } catch (error) {
      const refusal = telegramRefusal(error)
      if (refusal.blocked) {
        await this.prisma.forTenant(tenantId, (tx) =>
          tx.venueBotChat.updateMany({
            where: { tenantId, chatId: own.chatId },
            data: { blockedAt: new Date() },
          }),
        )
      }
      return refusal
    }
  }

  private async telegramId(tx: Tx, guestId: string): Promise<string | null> {
    const identity = await tx.guestIdentity.findFirst({
      where: { guestId, provider: 'TELEGRAM' },
      select: { externalId: true },
    })
    return identity?.externalId ?? null
  }

  /** Открывал ли гость приложение хоть раз: карту мог завести кассир, и показать негде. */
  private async everSignedIn(tx: Tx, guestId: string, telegramId: string | null): Promise<boolean> {
    return (
      telegramId !== null ||
      (await tx.guestDialogMessage.findFirst({
        where: { guestId, author: 'GUEST' },
        select: { id: true },
      })) !== null ||
      (await tx.guestSession.findFirst({ where: { guestId }, select: { id: true } })) !== null ||
      (await tx.guestIdentity.findFirst({ where: { guestId }, select: { id: true } })) !== null
    )
  }
}

/** Время сообщения — строго после предыдущего: порядок не зависит от случайного id. */
const nextMoment = (last: Date): Date => new Date(Math.max(Date.now(), last.getTime() + 1))
