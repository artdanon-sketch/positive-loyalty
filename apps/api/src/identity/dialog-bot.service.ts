import { Injectable, Logger } from '@nestjs/common'

import { getEnv } from '../common/config/env'
import { PrismaService } from '../core/prisma.service'
import type { Prisma } from '../generated/prisma/client'
import { SHARED_BOT, SurveyChatsService } from '../surveys/survey-chats.service'

import { dialogTexts } from './dialog-texts'
import { DialogService } from './dialog.service'
import type { ReceiveResult } from './dialog.service'
import { botMark, mainLine, type SharedLine } from './shared-bots'
import type { TelegramApi, TelegramText } from './telegram-api'
import { TelegramBotService } from './telegram-bot.service'

/**
 * Обычные сообщения гостя боту — в переписку с заведением. docs/02, раздел 5.15.1.
 *
 * ОБЩИЙ БОТ ОДИН НА ВСЕ ЗАВЕДЕНИЯ, и чужому ответ отдать нельзя. Адресат — по порядку:
 * сообщение, на которое гость ответил жестом «Ответить»; единственное заведение, которое
 * писало ему за две недели; единственная его переписка. Иначе не угадываем, а просим
 * ответить на нужное сообщение.
 *
 * У бота заведения вопроса нет: кому писали, тот и получит.
 *
 * БОТ НЕ МОЛЧИТ О НЕУДАЧЕ. Гость, которому не ответили, решит, что его прочли.
 */

/** Сколько дней письмо заведения считается свежим: ответ без жеста «Ответить» — ему. */
const RECENT_MS = 14 * 24 * 60 * 60 * 1000
/** Незнакомому чату на старое не отвечаем: это накопленное до подключения бота. */
const UNKNOWN_STALE_MS = 60 * 60 * 1000
const ATTEMPTS = 3
const RETRY_MS = 1_000

const STOP = /^\/stop(?:@\S+)?$/i
const COMMAND = /^\/\w+(?:@\S+)?$/

type Reply = (text: string) => Promise<unknown>

@Injectable()
export class DialogBotService {
  private readonly logger = new Logger(DialogBotService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly dialogs: DialogService,
    private readonly bot: TelegramBotService,
    private readonly surveys: SurveyChatsService,
  ) {}

  /**
   * Сообщение общему боту. `moved` — бот прежний, и следом он сам позовёт гостя в нового:
   * звать ещё и в приложение незачем.
   */
  async fromShared(
    message: TelegramText,
    line: SharedLine = mainLine(this.bot),
    moved = false,
  ): Promise<void> {
    const reply: Reply = (text) => line.api.sendMessage(message.chatId, text)
    const pointToApp = async (to: TelegramText): Promise<void> => {
      if (!moved) {
        await this.pointToApp(to, line.api)
      }
    }

    await this.guarded(message.locale, reply, async () => {
      const identity = await this.prisma.guestIdentity.findFirst({
        where: { provider: 'TELEGRAM', externalId: message.userId },
        select: { guestId: true },
      })
      if (identity === null) {
        await pointToApp(message)
        return
      }

      const { guestId } = identity
      const { locale, dialogs } = await this.conversations(guestId)
      const texts = dialogTexts(locale)

      if (message.text !== null && STOP.test(message.text)) {
        const open = dialogs.filter((dialog) => !dialog.stopped)
        for (const dialog of open) {
          await this.dialogs.setStopped(dialog.tenantId, guestId, true)
        }
        await reply(open.length === 0 ? texts.nothingToStop : texts.stopped(names(open)))
        return
      }

      if (dialogs.length === 0 || (message.text !== null && COMMAND.test(message.text))) {
        await pointToApp({ ...message, locale })
        return
      }

      const target = await this.target(guestId, message, dialogs, line.former)
      if (target === null) {
        const recent = dialogs.filter((dialog) => dialog.recent)
        await reply(texts.which(names(recent.length === 0 ? dialogs : recent)))
        return
      }

      await this.pass(target, guestId, message, botMark('shared', line.former), locale, reply)
    })
  }

  /** Сообщение боту заведения: чат уже связан с картой ссылкой-приглашением. */
  async fromVenue(tenantId: string, api: TelegramApi, message: TelegramText): Promise<void> {
    const reply: Reply = (text) => api.sendMessage(message.chatId, text)

    await this.guarded(message.locale, reply, async () => {
      const found = await this.prisma.forTenant(tenantId, async (tx) => {
        const guestId = await cardOfChat(tx, tenantId, message.chatId)
        if (guestId === null) {
          return null
        }
        // Пишет — значит, разблокировал.
        await tx.venueBotChat.updateMany({
          where: { tenantId, chatId: message.chatId, blockedAt: { not: null } },
          data: { blockedAt: null },
        })
        const [guest, tenant] = await Promise.all([
          tx.guest.findUnique({ where: { id: guestId }, select: { locale: true } }),
          tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { brandName: true } }),
        ])
        return {
          guestId,
          locale: guest?.locale ?? message.locale,
          venue: tenant.brandName,
        }
      })

      if (found === null) {
        if (message.sentAt === null || Date.now() - message.sentAt < UNKNOWN_STALE_MS) {
          await reply(dialogTexts(message.locale).unknownChat)
        }
        return
      }

      const { guestId, locale, venue } = found
      const texts = dialogTexts(locale)

      if (message.text !== null && STOP.test(message.text)) {
        const stopped = await this.dialogs.setStopped(tenantId, guestId, true)
        await reply(stopped ? texts.stopped(venue) : texts.nothingToStop)
        return
      }

      await this.pass({ tenantId, venue }, guestId, message, 'venue', locale, reply)
    })
  }

  private async pass(
    target: { readonly tenantId: string; readonly venue: string },
    guestId: string,
    message: TelegramText,
    bot: string,
    locale: string,
    reply: Reply,
  ): Promise<void> {
    const texts = dialogTexts(locale)

    if (message.text === null) {
      await reply(texts.textOnly)
      return
    }

    const result = await this.receive({
      tenantId: target.tenantId,
      guestId,
      text: message.text,
      // Telegram повторяет обновление, если мы не успели его подтвердить.
      dedupeKey: `tg:${bot}:${String(message.updateId)}:${String(message.messageId)}`,
    })

    if (result.refusal !== null) {
      await reply(result.refusal === 'LIMIT' ? texts.tooOften : texts.nobody)
    } else if (result.acknowledge) {
      await reply(texts.passed(target.venue))
    }
  }

  /** Запись с повтором: обновление Telegram второй раз не придёт. */
  private async receive(text: Parameters<DialogService['receive']>[0]): Promise<ReceiveResult> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.dialogs.receive(text)
      } catch (error) {
        if (attempt >= ATTEMPTS) {
          throw error
        }
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
      }
    }
  }

  private async target(
    guestId: string,
    message: TelegramText,
    dialogs: readonly Conversation[],
    former: boolean,
  ): Promise<Conversation | null> {
    if (message.replyTo !== null) {
      const { replyTo } = message
      const origin = await this.prisma.forGuest(guestId, (tx) =>
        tx.guestDialogMessage.findFirst({
          where: { guestId, telegramBot: botMark('SHARED', former), telegramMessageId: replyTo },
          select: { tenantId: true },
        }),
      )
      // Под опросом, который слов не ждал, — тому, от чьего имени он пришёл.
      const tenantId =
        origin?.tenantId ??
        (await this.surveys.asked([guestId], botMark(SHARED_BOT, former), replyTo))?.chat.tenantId
      // Ответил на рассылку или новость о заказе: чья она, мы не помним — не гадаем.
      return dialogs.find((dialog) => dialog.tenantId === tenantId) ?? null
    }

    const recent = dialogs.filter((dialog) => dialog.recent)
    if (recent.length === 1) {
      return recent[0] ?? null
    }
    return dialogs.length === 1 ? (dialogs[0] ?? null) : null
  }

  private async conversations(
    guestId: string,
  ): Promise<{ locale: string; dialogs: Conversation[] }> {
    const since = new Date(Date.now() - RECENT_MS)

    return this.prisma.forGuest(guestId, async (tx) => {
      const [guest, rows] = await Promise.all([
        tx.guest.findUnique({ where: { id: guestId }, select: { locale: true } }),
        tx.guestDialog.findMany({
          where: { guestId },
          orderBy: { lastMessageAt: 'desc' },
          select: {
            tenantId: true,
            stoppedAt: true,
            tenant: { select: { brandName: true } },
            messages: {
              where: { author: 'TEAM', createdAt: { gt: since } },
              take: 1,
              select: { id: true },
            },
          },
        }),
      ])

      return {
        locale: guest?.locale ?? 'ru',
        dialogs: rows.map((row) => ({
          tenantId: row.tenantId,
          venue: row.tenant.brandName,
          stopped: row.stoppedAt !== null,
          recent: row.messages.length > 0,
        })),
      }
    })
  }

  /** Писать некому: показываем, где в приложении написать заведению. */
  private async pointToApp({ chatId, locale }: TelegramText, api: TelegramApi): Promise<void> {
    const texts = dialogTexts(locale)
    const app = getEnv().guestAppUrl

    if (app === '') {
      await api.sendMessage(chatId, texts.nobody)
      return
    }
    await api.sendMessageWithCard(chatId, texts.nobody, {
      text: texts.open,
      url: new URL('/messages', app).toString(),
    })
  }

  private async guarded(locale: string, reply: Reply, work: () => Promise<void>): Promise<void> {
    try {
      await work()
    } catch (error) {
      this.logger.error(
        `Сообщение гостя боту не передано: ${error instanceof Error ? error.message : 'неизвестно'}`,
      )
      try {
        await reply(dialogTexts(locale).notPassed)
      } catch {
        // Telegram недоступен: сказать об этом тоже нечем.
      }
    }
  }
}

interface Conversation {
  readonly tenantId: string
  readonly venue: string
  readonly stopped: boolean
  /** Заведение писало за последние две недели. */
  readonly recent: boolean
}

/**
 * Чья карта за чатом бота заведения. Один человек мог подключить бота к двум своим картам:
 * отвечает он на ту переписку, что шла последней. Влитая карта — это карта, в которую влили.
 */
const cardOfChat = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
  chatId: string,
): Promise<string | null> => {
  const chats = await tx.venueBotChat.findMany({
    where: { tenantId, chatId },
    orderBy: { startedAt: 'desc' },
    select: { guestId: true },
  })
  const guestIds: string[] = []
  for (const { guestId } of chats) {
    guestIds.push(await currentCard(tx, tenantId, guestId))
  }

  const latest =
    guestIds.length < 2
      ? null
      : await tx.guestDialog.findFirst({
          where: { tenantId, guestId: { in: guestIds } },
          orderBy: { lastMessageAt: 'desc' },
          select: { guestId: true },
        })
  return latest?.guestId ?? guestIds[0] ?? null
}

/** Карту могли влить в другую, а ту — в третью. Замкнуться цепочка не может: счётчик — от сбоя. */
const currentCard = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
  guestId: string,
): Promise<string> => {
  let card = await tx.membership.findFirst({
    where: { tenantId, guestId },
    select: { guestId: true, mergedIntoId: true },
  })
  for (let step = 0; step < 10 && card !== null && card.mergedIntoId !== null; step += 1) {
    card = await tx.membership.findFirst({
      where: { tenantId, id: card.mergedIntoId },
      select: { guestId: true, mergedIntoId: true },
    })
  }
  return card?.guestId ?? guestId
}

const names = (dialogs: readonly { readonly venue: string }[]): string =>
  dialogs.map((dialog) => dialog.venue).join(', ')
