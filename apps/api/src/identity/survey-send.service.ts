import { Injectable, Logger } from '@nestjs/common'
import { surveyGiftCameText, surveyInviteText } from '@positive/contracts'

import { getEnv } from '../common/config/env'
import { forEachBackgroundTenant } from '../core/background-tenants'
import { tiredGuests } from '../core/guest-fatigue'
import { PrismaService } from '../core/prisma.service'
import type { SurveyDelivery } from '../generated/prisma/client'
import { SurveyAnswersService } from '../surveys/survey-answers.service'
import { SHARED_BOT } from '../surveys/survey-chats.service'
import { asGuest, asTenant, type Tx } from '../surveys/survey-places'
import { voiceOf, type SurveyVoice } from '../surveys/survey-voice'

import { telegramRefusal } from './guest-notifier.service'
import { nightEnd } from './points-notice'
import { PushService } from './push.service'
import { asksQuestion, surveyMessage } from './survey-message'
import { botMark, throughShared } from './shared-bots'
import type { BotMessage, TelegramApi } from './telegram-api'
import { TelegramApiFactory } from './telegram-api.factory'
import { TelegramBotService } from './telegram-bot.service'

/**
 * Опросы гостям: приглашение и «подарок пришёл». docs/02, раздел 5.22.
 *
 * ОДНО ПРИГЛАШЕНИЕ НА ГОСТЯ. Строку берут один раз (`claimedAt`), как у рассылок
 * (broadcast-send.service.ts): взятый и брошенный — «не дошло», повтор хуже молчания.
 *
 * ПРОВЕРЯЕМ ЕЩЁ РАЗ, В САМЫЙ МОМЕНТ ОТПРАВКИ. Между запуском и отправкой гость мог отказаться
 * от опросов, остановить переписку, ответить в приложении или получить четвёртое сообщение.
 *
 * НОЧЬЮ МОЛЧИМ, И В TELEGRAM ТОЖЕ: опрос никуда не спешит.
 *
 * КАНАЛ ОДИН: бот заведения, иначе общий бот, иначе уведомление приложения. Отказ одного
 * другим не догоняем: закрывший бота сказал всё ясно.
 */

/** Сообщений одного заведения за проход. */
const BATCH = 20
/** Одна отправка — секунды: взятый десять минут назад брошен. */
const ABANDONED_MS = 10 * 60 * 1000
/** Обычно «подарок у вас» говорит сам ответ. Молчит столько — значит, не сказал. */
const TELL_AFTER_MS = 2 * 60 * 1000
/** Дольше суток о пришедшем подарке не напоминаем: он виден на карте. */
const TELL_FOR_MS = 24 * 60 * 60 * 1000

type Channel =
  | { readonly kind: 'VENUE_BOT'; readonly api: TelegramApi; readonly chatId: string }
  | { readonly kind: 'TELEGRAM'; readonly chatId: string }
  | { readonly kind: 'PUSH' }

interface Venue {
  readonly tenantId: string
  readonly timezone: string
  readonly botToken: string | null
}

/** Опрос этому гостю сейчас слать не нужно — и почему. */
type Skip = Exclude<SurveyDelivery, 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED_MERGED'>

type Delivery =
  /** `former` — ушло через прежнего общего бота (shared-bots.ts). */
  | { readonly outcome: 'SENT'; readonly messageId: number | null; readonly former: boolean }
  /** Telegram точно не принял и просит подождать. */
  | { readonly outcome: 'LATER' }
  | { readonly outcome: 'FAILED'; readonly error: string }

@Injectable()
export class SurveySendService {
  private readonly logger = new Logger(SurveySendService.name)
  private stopping = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly answers: SurveyAnswersService,
    private readonly telegram: TelegramBotService,
    private readonly venueApi: TelegramApiFactory,
    private readonly push: PushService,
  ) {}

  /** Сервер останавливают: нового получателя не берём, начатого досылаем. */
  stop(): void {
    this.stopping = true
  }

  async tick(now = new Date()): Promise<void> {
    await forEachBackgroundTenant(this.prisma, this.logger, 'SURVEYS', now, async (tenantId) => {
      await this.dropAbandoned(tenantId, now)
      const venue = await this.venue(tenantId)
      const canDeliver = this.telegram.enabled || this.push.available || venue.botToken !== null
      if (!canDeliver || nightEnd(now, venue.timezone) !== null) {
        return
      }
      await this.tell(venue, now)
      // Выключатель останавливает новые приглашения; обещанное гостям доводим до конца.
      if (getEnv().surveysEnabled) {
        await this.invite(venue, now)
      }
    })
  }

  /** Взяли и пропали: дошло ли — неизвестно, второй раз не шлём. */
  private async dropAbandoned(tenantId: string, now: Date): Promise<void> {
    await this.prisma.forTenant(tenantId, (tx) =>
      tx.surveyRecipient.updateMany({
        where: {
          tenantId,
          delivery: 'PENDING',
          claimedAt: { lt: new Date(now.getTime() - ABANDONED_MS) },
        },
        data: { delivery: 'FAILED', error: 'Сервер перезапустился во время отправки' },
      }),
    )
  }

  private async invite(venue: Venue, now: Date): Promise<void> {
    const { tenantId } = venue
    const waiting = await this.prisma.forTenant(tenantId, (tx) =>
      tx.surveyRecipient.findMany({
        where: {
          tenantId,
          delivery: 'PENDING',
          claimedAt: null,
          participant: { survey: { status: 'RUNNING', endsAt: { gt: now } } },
        },
        orderBy: { id: 'asc' },
        take: BATCH,
        select: { id: true },
      }),
    )

    for (const { id } of waiting) {
      if (this.stopping || !(await this.inviteOne(venue, id, now))) {
        return
      }
    }
  }

  /** false — остальным тоже подождать. */
  private async inviteOne(venue: Venue, id: string, now: Date): Promise<boolean> {
    const { tenantId } = venue
    const claimed = await this.claim(venue, id, now)
    if (claimed === null) {
      return true
    }
    const { guestId, surveyId, channel } = claimed

    const step = await this.answers.current(guestId, surveyId, now)
    // Подарки разобрали до приглашения: зовём без них, обещать и тут же отказывать незачем.
    const withoutGift = step.outcome === 'GIFTS_OVER'
    if (!asksQuestion(step, true)) {
      await this.release(tenantId, id)
      return true
    }
    const voice = await this.prisma.$transaction((tx) => voiceOf(tx, surveyId, tenantId, guestId))

    const sent = await this.deliver(
      venue,
      guestId,
      channel,
      surveyMessage({
        surveyId,
        slot: 'LIVE',
        step,
        voice,
        marks: [],
        withoutGift,
        card: null,
      }),
      {
        title: voice.venue,
        body: inviteLine(voice, step.total, withoutGift),
        url: `/?venue=${tenantId}&survey=${surveyId}`,
      },
    )
    if (sent.outcome === 'LATER') {
      await this.release(tenantId, id)
      return false
    }

    await this.prisma.forTenant(tenantId, async (tx) => {
      // Карты могли слить, пока сообщение шло: экран — у того, чья строка теперь.
      const row = await tx.surveyRecipient.update({
        where: { id },
        data:
          sent.outcome === 'SENT'
            ? {
                delivery: 'SENT',
                channel: channel.kind,
                sentAt: new Date(),
                telegramMessageId: sent.messageId,
              }
            : { delivery: 'FAILED', channel: channel.kind, error: sent.error },
        select: { guestId: true },
      })
      if (sent.outcome === 'SENT' && channel.kind !== 'PUSH') {
        await tx.surveyChat.createMany({
          data: {
            surveyId,
            tenantId,
            guestId: row.guestId,
            bot: channel.kind === 'VENUE_BOT' ? tenantId : botMark(SHARED_BOT, sent.former),
            messageId: sent.messageId,
            withoutGift,
          },
          // Гость нажал кнопку раньше, чем мы записали отправку.
          skipDuplicates: true,
        })
      }
    })
    return true
  }

  /** Взять получателя и тут же, в той же транзакции, проверить, можно ли ему писать. */
  private async claim(
    venue: Venue,
    id: string,
    now: Date,
  ): Promise<{ guestId: string; surveyId: string; channel: Channel } | null> {
    const { tenantId } = venue
    return this.prisma.forTenant(tenantId, async (tx) => {
      const { count } = await tx.surveyRecipient.updateMany({
        where: {
          id,
          tenantId,
          delivery: 'PENDING',
          claimedAt: null,
          participant: { survey: { status: 'RUNNING' } },
        },
        data: { claimedAt: now },
      })
      if (count === 0) {
        return null
      }

      const { guestId, surveyId } = await tx.surveyRecipient.findUniqueOrThrow({ where: { id } })
      const channel = await this.channelOf(tx, venue, guestId)
      const skip = await refusalOf(tx, tenantId, guestId, surveyId, now)
      if (skip === null && channel !== null) {
        return { guestId, surveyId, channel }
      }
      await tx.surveyRecipient.update({
        where: { id },
        data: { delivery: skip ?? 'SKIPPED_NO_CHANNEL', claimedAt: null },
      })
      return null
    })
  }

  private async release(tenantId: string, id: string): Promise<void> {
    await this.prisma.forTenant(tenantId, (tx) =>
      tx.surveyRecipient.updateMany({
        where: { id, tenantId, delivery: 'PENDING' },
        data: { claimedAt: null },
      }),
    )
  }

  /** Подарок выдался позже ответа — «спасибо, он у вас» гость ещё не читал. */
  private async tell(venue: Venue, now: Date): Promise<void> {
    const { tenantId } = venue
    const owed = await this.prisma.forTenant(tenantId, (tx) =>
      tx.surveyResponse.findMany({
        where: {
          tenantId,
          giftState: 'ISSUED',
          giftToldAt: null,
          giftIssuedAt: { lt: new Date(now.getTime() - TELL_AFTER_MS) },
        },
        orderBy: { giftIssuedAt: 'asc' },
        take: BATCH,
        select: { id: true, surveyId: true, guestId: true, giftIssuedAt: true },
      }),
    )

    for (const { id, surveyId, guestId, giftIssuedAt } of owed) {
      if (this.stopping) {
        return
      }
      const where = { id, tenantId }
      const { count } = await this.prisma.forTenant(tenantId, (tx) =>
        tx.surveyResponse.updateMany({
          where: { ...where, giftToldAt: null },
          data: { giftToldAt: now },
        }),
      )
      const late = now.getTime() - (giftIssuedAt?.getTime() ?? 0) > TELL_FOR_MS
      if (count === 0 || late) {
        continue
      }

      const { voice, channel } = await this.prisma.forTenant(tenantId, async (tx) => ({
        voice: await voiceOf(tx, surveyId, tenantId, guestId),
        channel: await this.channelOf(tx, venue, guestId),
      }))
      if (channel === null || voice.gift === null) {
        continue
      }
      const text = surveyGiftCameText({ venue: voice.venue, gift: voice.gift }, voice.locale)
      const sent = await this.deliver(
        venue,
        guestId,
        channel,
        { text, bold: [{ offset: 0, length: voice.venue.length }] },
        {
          title: voice.venue,
          body: text.slice(voice.venue.length + 1),
          url: `/?venue=${tenantId}`,
        },
      )
      if (sent.outcome === 'LATER') {
        await this.prisma.forTenant(tenantId, (tx) =>
          tx.surveyResponse.updateMany({ where, data: { giftToldAt: null } }),
        )
        return
      }
    }
  }

  private async channelOf(tx: Tx, venue: Venue, guestId: string): Promise<Channel | null> {
    const { tenantId, botToken } = venue
    if (botToken !== null) {
      const chat = await tx.venueBotChat.findFirst({
        where: { tenantId, guestId, blockedAt: null },
        select: { chatId: true },
      })
      if (chat !== null) {
        return { kind: 'VENUE_BOT', api: this.venueApi.for(botToken), chatId: chat.chatId }
      }
    }
    if (this.telegram.enabled) {
      const identity = await tx.guestIdentity.findFirst({
        where: { guestId, provider: 'TELEGRAM' },
        // После слияния карт аккаунтов бывает два: пишем туда, где человек был последним.
        orderBy: { lastSeenAt: { sort: 'desc', nulls: 'last' } },
        select: { externalId: true },
      })
      if (identity !== null) {
        return { kind: 'TELEGRAM', chatId: identity.externalId }
      }
    }
    return (await this.push.reachable(tx, [guestId])).length > 0 ? { kind: 'PUSH' } : null
  }

  private async deliver(
    { tenantId }: Venue,
    guestId: string,
    channel: Channel,
    message: BotMessage,
    notice: { readonly title: string; readonly body: string; readonly url: string },
  ): Promise<Delivery> {
    if (channel.kind === 'PUSH') {
      const error = await this.push.sendToGuest(guestId, notice)
      return error === null
        ? { outcome: 'SENT', messageId: null, former: false }
        : { outcome: 'FAILED', error: error.slice(0, 200) }
    }

    try {
      const send = (api: TelegramApi) => api.sendRich(channel.chatId, message)
      const { result: messageId, former } =
        channel.kind === 'VENUE_BOT'
          ? { result: await send(channel.api), former: false }
          : await throughShared(this.telegram, send)
      return { outcome: 'SENT', messageId, former }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      if (/too many requests/i.test(reason)) {
        this.logger.warn('Telegram просит подождать — опросы продолжим следующим проходом')
        return { outcome: 'LATER' }
      }
      if (channel.kind === 'VENUE_BOT' && telegramRefusal(error).blocked) {
        await this.prisma.forTenant(tenantId, (tx) =>
          tx.venueBotChat.updateMany({
            where: { tenantId, chatId: channel.chatId },
            data: { blockedAt: new Date() },
          }),
        )
      }
      return { outcome: 'FAILED', error: reason.slice(0, 200) }
    }
  }

  private async venue(tenantId: string): Promise<Venue> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const { timezone } = await tx.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { timezone: true },
      })
      const bot = await tx.venueBot.findFirst({
        where: { tenantId, isActive: true },
        select: { token: true },
      })
      return { tenantId, timezone, botToken: bot?.token ?? null }
    })
  }
}

/** Приглашение одной строкой — для уведомления: имя заведения уже в его заголовке. */
const inviteLine = (voice: SurveyVoice, questions: number, withoutGift: boolean): string => {
  const { venue, locale, gift } = voice
  return surveyInviteText({ venue, questions, gift: withoutGift ? null : gift }, locale).slice(
    venue.length + 1,
  )
}

/** Почему этому гостю опрос не слать. null — можно. */
const refusalOf = async (
  tx: Tx,
  tenantId: string,
  guestId: string,
  surveyId: string,
  now: Date,
): Promise<Skip | null> => {
  const guest = await tx.guest.findUnique({
    where: { id: guestId },
    select: { surveysOptOut: true },
  })
  const stopped = await tx.guestDialog.count({
    where: { tenantId, guestId, stoppedAt: { not: null } },
  })
  if (guest?.surveysOptOut === true || stopped > 0) {
    return 'SKIPPED_OPTED_OUT'
  }

  // Начал или отказался в приложении. После слияния карт ответ бывает и от другого заведения
  // сети — смотрим глазами гостя.
  await asGuest(tx, guestId)
  const answered = await tx.surveyResponse.count({ where: { surveyId, guestId, slot: 'LIVE' } })
  await asTenant(tx, tenantId)
  if (answered > 0) {
    return 'SKIPPED_ANSWERED'
  }

  return (await tiredGuests(tx, tenantId, [guestId], now)).has(guestId) ? 'SKIPPED_FATIGUE' : null
}
