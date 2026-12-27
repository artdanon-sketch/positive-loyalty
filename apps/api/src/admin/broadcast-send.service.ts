import { Injectable, Logger } from '@nestjs/common'
import type { BroadcastGift } from '@positive/contracts'

import { getEnv } from '../common/config/env'
import { forEachBackgroundTenant } from '../core/background-tenants'
import { mergeBroadcasts } from '../core/broadcast-merge'
import { PrismaService } from '../core/prisma.service'
import { Prisma } from '../generated/prisma/client'
import { PushService } from '../identity/push.service'
import { throughShared } from '../identity/shared-bots'
import { TelegramApiFactory } from '../identity/telegram-api.factory'
import { TelegramBotService } from '../identity/telegram-bot.service'
import { currentCard } from '../surveys/survey-places'
import { BroadcastGiftService, parseGift } from './broadcast-gift.service'

/**
 * Отправка рассылок. docs/02, раздел 5.4.
 *
 * ПОРЦИЯМИ И В ФОНЕ. Запрос владельца не ждёт тысячу обращений к Telegram:
 * «отправить» создаёт список получателей, а сюда приходит фоновый проход.
 *
 * ОДИН ПОЛУЧАТЕЛЬ — ОДНА СТРОКА, И БЕРУТ ЕЁ ОДИН РАЗ (`claimedAt`). Отметка ставится прямо
 * перед отправкой, итог — сразу после ответа. Выкатка поднимает новый процесс, пока старый
 * ещё шлёт, а убить могут и посередине: без отметки гость получал бы сообщение дважды.
 * Взятый и брошенный уходит в «не дошло» — лишнее молчание дешевле повтора. Берём ПО ОДНОМУ,
 * а не порцией: иначе остановка стоила бы сообщения всем двадцати, кому ещё и не слали.
 *
 * ПРОТУХШЕЕ НЕ ОТПРАВЛЯЕМ. «Сегодня вечером», пришедшее завтра, хуже неприсланного:
 * рассылка, не ушедшая за сутки, останавливается, и владелец видит это в архиве.
 *
 * СВОЙ БОТ ЗАВЕДЕНИЯ — ПЕРВЫЙ ИЗ КАНАЛОВ. Сообщение от «Kata Beach Kitchen»
 * читают иначе, чем сообщение от «BonusOK»: от имени отправителя
 * зависит, откроют его или отпишутся. Если гость запустил бота кафе — пишем
 * туда, и только иначе через общего.
 *
 * ДВА КАНАЛА, TELEGRAM ПЕРВЫЙ. В Telegram сообщение остаётся в переписке и его
 * можно перечитать; уведомление в приложении живёт до первого нажатия. Поэтому
 * тем, у кого связан Telegram, шлём туда, а уведомление — тем, у кого его нет,
 * но кто поставил карту на телефон. Двух каналов одному человеку не бывает:
 * это одно сообщение, а не два.
 *
 * ОТКАЗ TELEGRAM — НЕ ПОЛОМКА РАССЫЛКИ. Гость, закрывший бота, отвечает ошибкой
 * «bot was blocked»; это судьба одного получателя, а не повод остановить остальные.
 * Текст ошибки сохраняется — владельцу в архиве видно, почему не дошло.
 *
 * ЖИВЁТ В API, А НЕ В ВОРКЕРЕ, как и остальные разгребатели (docs/09, Э3).
 *
 * ПОДАРКИ — В ТОМ ЖЕ ПРОХОДЕ, НО ОТДЕЛЬНО ОТ ДОСТАВКИ (broadcast-gift.service.ts).
 * Подарок получает и тот, кому слать некуда, поэтому выдаётся даже там, где нет
 * ни одного канала, а рассылка закрывается, когда закончены и сообщения, и подарки.
 */

/** Сколько сообщений отправляем за один проход: у Telegram предел около 30 в секунду. */
const BATCH = 20

/** Сколько рассылок берём за проход: обычно работает одна, но очередь не должна вставать. */
const BROADCASTS_PER_TICK = 3

/** Сколько ждём после назначенного времени, прежде чем признать рассылку протухшей. */
const STALE_MS = 24 * 60 * 60 * 1000

/** Одна отправка — секунды: взятый десять минут назад брошен. */
const ABANDONED_MS = 10 * 60 * 1000

/** От чьего имени шлём: имя заведения и ключ его бота, если бот свой. */
interface VenueSender {
  readonly brandName: string
  readonly botToken: string | null
}

export interface BroadcastTickResult {
  readonly sent: number
  readonly failed: number
}

@Injectable()
export class BroadcastSendService {
  private readonly logger = new Logger(BroadcastSendService.name)
  private stopping = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramBotService,
    private readonly push: PushService,
    private readonly venueApi: TelegramApiFactory,
    private readonly gifts: BroadcastGiftService,
  ) {}

  /** Сервер останавливают: нового получателя не берём, начатого досылаем. */
  stop(): void {
    this.stopping = true
  }

  /** Один проход: отправить то, что созрело. Заведения без рассылок не стоят ни одного запроса. */
  async tick(now: Date = new Date()): Promise<BroadcastTickResult> {
    let sent = 0
    let failed = 0

    await forEachBackgroundTenant(this.prisma, this.logger, 'BROADCASTS', now, async (tenantId) => {
      const result = await this.tickTenant(tenantId, now)
      sent += result.sent
      failed += result.failed
    })

    return { sent, failed }
  }

  private async tickTenant(tenantId: string, now: Date): Promise<BroadcastTickResult> {
    const venue = await this.venue(tenantId)
    // Ни общего бота, ни уведомлений, ни своего бота — слать нечем. Это состояние среды,
    // а не сбой: сообщения ждут канала. Подарки при этом выдаются — они от него не зависят.
    const canDeliver = this.telegram.enabled || this.push.available || venue.botToken !== null

    await this.stopStale(tenantId, now)

    const due = await this.prisma.forTenant(tenantId, (tx) =>
      tx.broadcast.findMany({
        where: {
          tenantId,
          status: { in: ['SCHEDULED', 'SENDING'] },
          sendAt: { lte: now },
          // Без канала браться стоит только за рассылки с подарком.
          ...(canDeliver ? {} : { NOT: { gift: { equals: Prisma.AnyNull } } }),
        },
        orderBy: [{ sendAt: 'asc' }, { id: 'asc' }],
        take: BROADCASTS_PER_TICK,
        select: { id: true, text: true, gift: true },
      }),
    )

    let sent = 0
    let failed = 0

    for (const broadcast of due) {
      const result = await this.send(
        tenantId,
        broadcast.id,
        broadcast.text,
        parseGift(broadcast.gift),
        now,
        canDeliver,
        venue,
      )
      sent += result.sent
      failed += result.failed
    }

    return { sent, failed }
  }

  /** Остановить то, что не ушло за сутки после своего времени. */
  private async stopStale(tenantId: string, now: Date): Promise<void> {
    const { count } = await this.prisma.forTenant(tenantId, (tx) =>
      tx.broadcast.updateMany({
        where: {
          tenantId,
          status: { in: ['SCHEDULED', 'SENDING'] },
          sendAt: { lt: new Date(now.getTime() - STALE_MS) },
        },
        data: { status: 'CANCELLED', stopReason: 'STALE', finishedAt: now },
      }),
    )
    if (count > 0) {
      this.logger.warn(`Рассылок остановлено, не ушли за сутки: ${String(count)}, ${tenantId}`)
    }
  }

  private async send(
    tenantId: string,
    broadcastId: string,
    text: string,
    gift: BroadcastGift | null,
    now: Date,
    canDeliver: boolean,
    venue: VenueSender,
  ): Promise<BroadcastTickResult> {
    await this.prisma.forTenant(tenantId, async (tx) =>
      tx.broadcast.updateMany({
        where: { id: broadcastId, tenantId, status: 'SCHEDULED' },
        data: { status: 'SENDING', startedAt: now },
      }),
    )

    await this.settleMerged(tenantId, broadcastId, now)

    // Подарки — первыми: они не ждут Telegram, и упавшая доставка не должна
    // оставить гостя без обещанного.
    const giftsDone =
      gift === null ? true : (await this.gifts.give(tenantId, broadcastId, gift, now)).done

    if (!canDeliver) {
      return { sent: 0, failed: 0 }
    }

    const pending = await this.prisma.forTenant(tenantId, async (tx) =>
      this.batch(tx, tenantId, broadcastId),
    )

    if (pending.length === 0) {
      if (giftsDone) {
        await this.finish(tenantId, broadcastId, now, gift !== null)
      }
      return { sent: 0, failed: 0 }
    }

    let sent = 0
    let failed = 0

    for (const recipient of pending) {
      if (this.stopping) {
        break
      }
      if (!(await this.claim(tenantId, recipient.id))) {
        continue
      }

      const { channel, outcome } = await this.deliverTo(tenantId, venue, recipient, text)

      await this.prisma.forTenant(tenantId, async (tx) =>
        tx.broadcastRecipient.updateMany({
          where: { id: recipient.id, tenantId },
          data:
            outcome === null
              ? { delivery: 'SENT', channel, sentAt: new Date() }
              : { delivery: 'FAILED', channel, error: outcome },
        }),
      )

      if (outcome === null) {
        sent += 1
      } else {
        failed += 1
      }
    }

    return { sent, failed }
  }

  /**
   * Свести строки карт, влитых раньше, чем они попали в список: слияние прошло, пока рассылка
   * создавалась, — или до того, как слияние научилось переносить рассылки (27.12.2026).
   */
  private async settleMerged(tenantId: string, broadcastId: string, now: Date): Promise<void> {
    await this.prisma.forTenant(tenantId, async (tx) => {
      const strays = await tx.$queryRaw<Array<{ guestId: string }>>`
        SELECT r."guestId" FROM "BroadcastRecipient" r
        WHERE r."tenantId" = ${tenantId} AND r."broadcastId" = ${broadcastId}
          AND ((r."delivery" = 'PENDING' AND r."claimedAt" IS NULL) OR r."giftAt" IS NULL)
          AND NOT EXISTS (
            SELECT 1 FROM "Membership" m
            WHERE m."tenantId" = r."tenantId" AND m."guestId" = r."guestId"
              AND m."mergedIntoId" IS NULL
          )
      `
      for (const { guestId } of strays) {
        const card = await currentCard(tx, guestId)
        if (card !== guestId) {
          await mergeBroadcasts(tx, tenantId, card, guestId, now)
        }
      }
    })
  }

  /** Взять получателя. false — его уже взял соседний процесс. */
  private async claim(tenantId: string, recipientId: string): Promise<boolean> {
    const { count } = await this.prisma.forTenant(tenantId, (tx) =>
      tx.broadcastRecipient.updateMany({
        where: { id: recipientId, tenantId, delivery: 'PENDING', claimedAt: null },
        data: { claimedAt: new Date() },
      }),
    )
    return count === 1
  }

  /** Выбрать канал и отправить: бот заведения, общий бот, уведомление на устройство. */
  private async deliverTo(
    tenantId: string,
    venue: VenueSender,
    recipient: { guestId: string; chatId: string | null; venueChatId: string | null },
    text: string,
  ): Promise<{ channel: string; outcome: string | null }> {
    // Свой бот заведения — первым: сообщение от кафе читают иначе, чем
    // сообщение от сервиса.
    if (venue.botToken !== null && recipient.venueChatId !== null) {
      return {
        channel: 'VENUE_BOT',
        outcome: await this.deliverVia(tenantId, venue.botToken, recipient.venueChatId, text),
      }
    }
    if (recipient.chatId !== null) {
      return { channel: 'TELEGRAM', outcome: await this.deliver(recipient.chatId, text) }
    }
    return {
      channel: 'PUSH',
      outcome: await this.push.sendToGuest(recipient.guestId, {
        title: venue.brandName,
        body: text,
      }),
    }
  }

  /**
   * Очередная порция: получатели, которым ещё не слали, вместе с каналом.
   *
   * `chatId: null` означает «шлём уведомлением в приложение»: Telegram у гостя
   * нет, но устройство с подпиской есть.
   */
  private async batch(
    tx: Prisma.TransactionClient,
    tenantId: string,
    broadcastId: string,
  ): Promise<
    Array<{ id: string; guestId: string; chatId: string | null; venueChatId: string | null }>
  > {
    // Взяли и пропали: процесс перезапустили посреди порции. Дошло ли — неизвестно,
    // второй раз не шлём.
    await tx.broadcastRecipient.updateMany({
      where: {
        tenantId,
        broadcastId,
        delivery: 'PENDING',
        claimedAt: { lt: new Date(Date.now() - ABANDONED_MS) },
      },
      data: { delivery: 'FAILED', error: 'Сервер перезапустился во время отправки' },
    })

    const rows = await tx.broadcastRecipient.findMany({
      where: { tenantId, broadcastId, delivery: 'PENDING', claimedAt: null },
      orderBy: { id: 'asc' },
      take: BATCH,
      select: { id: true, guestId: true },
    })

    if (rows.length === 0) {
      return []
    }

    const guestIds = rows.map((row) => row.guestId)

    const [identities, devices, venueChats] = await Promise.all([
      this.telegram.enabled
        ? tx.guestIdentity.findMany({
            where: { guestId: { in: guestIds }, provider: 'TELEGRAM' },
            select: { guestId: true, externalId: true },
          })
        : Promise.resolve([]),
      this.push.reachable(tx, guestIds),
      // Чаты у бота самого заведения: им пишем в первую очередь.
      tx.venueBotChat.findMany({
        where: { tenantId, guestId: { in: guestIds }, blockedAt: null },
        select: { guestId: true, chatId: true },
      }),
    ])

    const chats = new Map(identities.map((identity) => [identity.guestId, identity.externalId]))
    const ownChats = new Map(venueChats.map((chat) => [chat.guestId, chat.chatId]))
    const withDevice = new Set(devices)

    // Гость мог отвязать Telegram и снести приложение между созданием рассылки
    // и отправкой — это не ошибка доставки, а исчезнувший канал.
    const gone = rows
      .filter(
        (row) =>
          !chats.has(row.guestId) && !withDevice.has(row.guestId) && !ownChats.has(row.guestId),
      )
      .map((row) => row.id)

    if (gone.length > 0) {
      await tx.broadcastRecipient.updateMany({
        where: { id: { in: gone }, tenantId, delivery: 'PENDING', claimedAt: null },
        data: { delivery: 'SKIPPED_NO_CHANNEL' },
      })
    }

    return rows.flatMap(
      (
        row,
      ): Array<{
        id: string
        guestId: string
        chatId: string | null
        venueChatId: string | null
      }> => {
        const venueChatId = ownChats.get(row.guestId) ?? null
        const chatId = chats.get(row.guestId) ?? null

        if (venueChatId !== null || chatId !== null) {
          return [{ id: row.id, guestId: row.guestId, chatId, venueChatId }]
        }

        return withDevice.has(row.guestId)
          ? [{ id: row.id, guestId: row.guestId, chatId: null, venueChatId: null }]
          : []
      },
    )
  }

  /** Имя заведения — заголовок уведомления: гость должен видеть, от кого оно. */
  private venue(tenantId: string): Promise<VenueSender> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const [tenant, bot] = await Promise.all([
        tx.tenant.findUnique({ where: { id: tenantId }, select: { brandName: true } }),
        tx.venueBot.findFirst({ where: { tenantId, isActive: true }, select: { token: true } }),
      ])
      return { brandName: tenant?.brandName ?? 'BonusOK', botToken: bot?.token ?? null }
    })
  }

  /**
   * Отправка через бота заведения.
   *
   * Отказ «гость заблокировал бота» помечает чат: писать в него дальше значит
   * копить «не доставлено» на пустом месте.
   */
  private async deliverVia(
    tenantId: string,
    token: string,
    chatId: string,
    text: string,
  ): Promise<string | null> {
    try {
      await this.venueApi.for(token).sendMessage(chatId, text)

      return null
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)

      if (message.includes('blocked') || message.includes('bot was blocked')) {
        await this.prisma.forTenant(tenantId, (tx) =>
          tx.venueBotChat.updateMany({
            where: { tenantId, chatId },
            data: { blockedAt: new Date() },
          }),
        )
      }

      return message.slice(0, 200)
    }
  }

  /**
   * Отправить одному. null — дошло, строка — причина отказа.
   *
   * С кнопкой «Открыть карту», если адрес приложения задан: гость читает
   * сообщение здесь и сейчас, и заставлять его искать бота в списке чатов
   * значит потерять половину тех, кто уже собрался зайти.
   */
  private async deliver(chatId: string, text: string): Promise<string | null> {
    const card = getEnv().guestAppUrl

    try {
      await throughShared(this.telegram, (api, note) =>
        card === ''
          ? api.sendMessage(chatId, `${text}${note}`)
          : api.sendMessageWithCard(chatId, `${text}${note}`, { text: 'Открыть карту', url: card }),
      )

      return null
    } catch (error) {
      return error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200)
    }
  }

  /** Рассылка закрывается, когда не осталось никого в ожидании — ни сообщения, ни подарка. */
  private async finish(
    tenantId: string,
    broadcastId: string,
    now: Date,
    hasGift: boolean,
  ): Promise<void> {
    await this.prisma.forTenant(tenantId, async (tx) => {
      const left = await tx.broadcastRecipient.count({
        where: {
          tenantId,
          broadcastId,
          OR: [{ delivery: 'PENDING' }, ...(hasGift ? [{ giftAt: null }] : [])],
        },
      })

      if (left > 0) {
        return
      }

      await tx.broadcast.updateMany({
        where: { id: broadcastId, tenantId, status: { in: ['SCHEDULED', 'SENDING'] } },
        data: { status: 'SENT', finishedAt: now },
      })
    })

    this.logger.log(`Рассылка ${broadcastId} отправлена`)
  }
}
