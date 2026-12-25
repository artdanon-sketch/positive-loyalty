import { Injectable } from '@nestjs/common'

import { getEnv } from '../common/config/env'

import { NO_PUSH_DEVICE, PushService } from './push.service'
import { TelegramBotService } from './telegram-bot.service'

/** Отказы Telegram, которые повтор не исправит: гость закрыл боту дорогу. */
const TELEGRAM_FOREVER = /blocked|chat not found|deactivated|can't initiate/i

/** SENT — дошло хоть куда-то, RETRY — стоит повторить, NO_CHANNEL — гостю некуда писать. */
export type NotifyOutcome = 'SENT' | 'RETRY' | 'NO_CHANNEL'

export interface GuestNotice {
  readonly guestId: string
  /** Чат с общим ботом; null — Telegram гость не привязал. */
  readonly chatId: string | null
  /** Заведение: заголовок уведомления в приложении. */
  readonly title: string
  readonly text: string
  /** Текст для Telegram, если он отличается. Заголовка там нет. */
  readonly telegramText?: string
  /** Экран, который открывает нажатие. */
  readonly path: string
  /** Подпись кнопки под сообщением в Telegram. */
  readonly button: string
  /** Ночь: в Telegram — без звука, на телефон не шлём (уведомление там всегда со звуком). */
  readonly quiet?: boolean
}

/** Чем кончилась доставка по каждому каналу. */
export interface NoticeReport {
  readonly telegram: TelegramReport
  readonly push: NotifyOutcome
}

export interface TelegramReport {
  readonly outcome: NotifyOutcome
  /** Номер сообщения у бота; null — не ушло или Telegram номера не назвал. */
  readonly messageId: number | null
  /** Гость заблокировал бота — это его отказ, а не сбой. */
  readonly blocked: boolean
}

/** Разбор отказа Telegram: общий для своего и общего бота. */
export const telegramRefusal = (error: unknown): TelegramReport => {
  const message = error instanceof Error ? error.message : ''

  return {
    outcome: TELEGRAM_FOREVER.test(message) ? 'NO_CHANNEL' : 'RETRY',
    messageId: null,
    blocked: /blocked|deactivated/i.test(message),
  }
}

const NO_TELEGRAM: TelegramReport = { outcome: 'NO_CHANNEL', messageId: null, blocked: false }

/**
 * Личное сообщение гостю: в Telegram И в приложение сразу. Владелец 15.12.2026:
 * «уведомления должны поступать в приложение и Телеграм» — поэтому оба канала, а не «первый
 * доступный», как у рассылок. Пишет общий бот: он есть у каждого, кто вошёл через Telegram.
 */
@Injectable()
export class GuestNotifierService {
  constructor(
    private readonly telegram: TelegramBotService,
    private readonly push: PushService,
  ) {}

  async send(notice: GuestNotice): Promise<NotifyOutcome> {
    const { telegram, push } = await this.report(notice)
    const results = [telegram.outcome, push]

    return results.includes('SENT') ? 'SENT' : results.includes('RETRY') ? 'RETRY' : 'NO_CHANNEL'
  }

  /** То же, но с ответом по каждому каналу: переписке мало знать «дошло хоть куда-то». */
  async report(notice: GuestNotice): Promise<NoticeReport> {
    const [telegram, push] = await Promise.all([this.viaTelegram(notice), this.viaPush(notice)])

    return { telegram, push }
  }

  private async viaTelegram(notice: GuestNotice): Promise<TelegramReport> {
    if (notice.chatId === null || !this.telegram.enabled) {
      return NO_TELEGRAM
    }

    const text = notice.telegramText ?? notice.text
    const app = getEnv().guestAppUrl
    const options = notice.quiet === true ? [{ silent: true }] : []

    try {
      const messageId =
        app === ''
          ? await this.telegram.api.sendMessage(notice.chatId, text, ...options)
          : await this.telegram.api.sendMessageWithCard(
              notice.chatId,
              text,
              { text: notice.button, url: new URL(notice.path, app).toString() },
              ...options,
            )
      return { outcome: 'SENT', messageId, blocked: false }
    } catch (error) {
      return telegramRefusal(error)
    }
  }

  private async viaPush(notice: GuestNotice): Promise<NotifyOutcome> {
    const { guestId, title, text, path } = notice
    if (!this.push.available || notice.quiet === true) {
      return 'NO_CHANNEL'
    }

    const outcome = await this.push.sendToGuest(guestId, { title, body: text, url: path })
    return outcome === null ? 'SENT' : outcome === NO_PUSH_DEVICE ? 'NO_CHANNEL' : 'RETRY'
  }
}
