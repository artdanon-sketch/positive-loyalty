import { Injectable } from '@nestjs/common'

import { getEnv } from '../common/config/env'

import { NO_PUSH_DEVICE, PushService } from './push.service'
import { TelegramBotService } from './telegram-bot.service'

/** Отказы Telegram, которые повтор не исправит: гость закрыл боту дорогу. */
const TELEGRAM_FOREVER = /blocked|chat not found|deactivated/i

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
}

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
    const results = await Promise.all([this.viaTelegram(notice), this.viaPush(notice)])

    return results.includes('SENT') ? 'SENT' : results.includes('RETRY') ? 'RETRY' : 'NO_CHANNEL'
  }

  private async viaTelegram(notice: GuestNotice): Promise<NotifyOutcome> {
    if (notice.chatId === null || !this.telegram.enabled) {
      return 'NO_CHANNEL'
    }

    const text = notice.telegramText ?? notice.text
    const app = getEnv().guestAppUrl

    try {
      if (app === '') {
        await this.telegram.api.sendMessage(notice.chatId, text)
      } else {
        await this.telegram.api.sendMessageWithCard(notice.chatId, text, {
          text: notice.button,
          url: new URL(notice.path, app).toString(),
        })
      }
      return 'SENT'
    } catch (error) {
      return TELEGRAM_FOREVER.test(error instanceof Error ? error.message : '')
        ? 'NO_CHANNEL'
        : 'RETRY'
    }
  }

  private async viaPush({ guestId, title, text, path }: GuestNotice): Promise<NotifyOutcome> {
    if (!this.push.available) {
      return 'NO_CHANNEL'
    }

    const outcome = await this.push.sendToGuest(guestId, { title, body: text, url: path })
    return outcome === null ? 'SENT' : outcome === NO_PUSH_DEVICE ? 'NO_CHANNEL' : 'RETRY'
  }
}
