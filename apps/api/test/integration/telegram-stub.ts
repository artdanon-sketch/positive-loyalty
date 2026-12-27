import { vi } from 'vitest'

import type { TelegramUpdate } from '../../src/identity/telegram-api'

/**
 * Telegram понарошку: подменён сам запрос в сеть, поэтому проверяется и то, что мы шлём.
 * Настоящему боту отсюда не уходит ничего — любой другой адрес роняет тест.
 */

interface Button {
  readonly text: string
  readonly callback_data?: string
  readonly web_app?: { readonly url: string }
  readonly url?: string
}

export interface StubMessage {
  readonly bot: string
  readonly chatId: string
  readonly id: number
  text: string
  bold: string[]
  buttons: Button[]
  readonly forceReply: boolean
}

interface Body {
  chat_id?: string
  message_id?: number
  text?: string
  entities?: Array<{ type: string; offset: number; length: number }>
  reply_markup?: { inline_keyboard?: Button[][]; force_reply?: boolean }
  callback_query_id?: string
}

export class TelegramStub {
  readonly messages: StubMessage[] = []
  readonly toasts: Array<string | undefined> = []
  /** Отказать следующим вызовам: метод и причина. null — всё работает. */
  refuse: { method: string; reason: string } | null = null
  /** Между «Telegram принял» и нашим ответом: здесь тест роняет сервер или нажимает кнопку. */
  afterSend: ((message: StubMessage) => Promise<void> | void) | null = null
  /** Имена ботов по ключу. Не назван — `guest_test_bot`. */
  readonly names = new Map<string, string>()
  /** «Начать» не нажимали: такому боту писать этому человеку нельзя. */
  notStarted: (bot: string, chatId: string) => boolean = () => false
  /** Все обращения по порядку. */
  readonly calls: Array<{ readonly bot: string; readonly method: string }> = []
  private next = 1_000
  private updates = 1

  install(): void {
    vi.stubGlobal('fetch', (url: string, init: { body: string }) => this.serve(url, init.body))
  }

  in(chatId: string): StubMessage[] {
    return this.messages.filter((message) => message.chatId === chatId)
  }

  last(chatId: string): StubMessage {
    const message = this.in(chatId).at(-1)
    if (message === undefined) {
      throw new Error(`В чат ${chatId} ничего не пришло`)
    }
    return message
  }

  /** Обновление «нажал кнопку с такой подписью». */
  press(message: StubMessage, label: string, userId = message.chatId): TelegramUpdate {
    const button = message.buttons.find((item) => item.text === label)
    if (button?.callback_data === undefined) {
      throw new Error(
        `Нет кнопки «${label}», есть: ${message.buttons.map((item) => item.text).join(', ')}`,
      )
    }
    return this.pressData(message, button.callback_data, userId)
  }

  pressData(message: StubMessage, data: string, userId = message.chatId): TelegramUpdate {
    return {
      update_id: (this.updates += 1),
      callback_query: {
        id: `cb${String(this.updates)}`,
        from: { id: Number(userId), is_bot: false, language_code: 'ru' },
        data,
        message: {
          message_id: message.id,
          chat: { id: Number(userId), type: 'private' },
        },
      },
    }
  }

  says(chatId: string, text: string | undefined, replyTo?: number): TelegramUpdate {
    return {
      update_id: (this.updates += 1),
      message: {
        message_id: (this.next += 1),
        from: { id: Number(chatId), is_bot: false, language_code: 'ru' },
        chat: { id: Number(chatId), type: 'private' },
        date: Math.floor(Date.now() / 1_000),
        ...(text === undefined ? {} : { text }),
        ...(replyTo === undefined ? {} : { reply_to_message: { message_id: replyTo } }),
      },
    }
  }

  private async serve(url: string, raw: string): Promise<Response> {
    const match = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(url)
    if (match === null) {
      throw new Error(`Тест полез в сеть: ${url}`)
    }
    const [, bot = '', method = ''] = match
    const body = JSON.parse(raw) as Body
    this.calls.push({ bot, method })
    if (this.refuse?.method === method) {
      return Response.json({ ok: false, description: this.refuse.reason })
    }
    return this.answer(bot, method, body)
  }

  private async answer(bot: string, method: string, body: Body): Promise<Response> {
    const chatId = String(body.chat_id)
    const look = {
      text: body.text ?? '',
      bold: (body.entities ?? []).map((part) =>
        (body.text ?? '').slice(part.offset, part.offset + part.length),
      ),
      buttons: (body.reply_markup?.inline_keyboard ?? []).flat(),
    }

    switch (method) {
      case 'getMe':
        return Response.json({
          ok: true,
          result: { id: 1, username: this.names.get(bot) ?? 'guest_test_bot' },
        })
      case 'getChat':
        return this.notStarted(bot, chatId)
          ? Response.json({ ok: false, description: 'Bad Request: chat not found' })
          : Response.json({
              ok: true,
              result: { id: Number(chatId), type: 'private', username: `guest${chatId}` },
            })
      case 'sendMessage': {
        if (this.notStarted(bot, chatId)) {
          return Response.json({ ok: false, description: 'Bad Request: chat not found' })
        }
        const message: StubMessage = {
          bot,
          chatId,
          id: (this.next += 1),
          ...look,
          forceReply: body.reply_markup?.force_reply === true,
        }
        this.messages.push(message)
        await this.afterSend?.(message)
        return Response.json({ ok: true, result: { message_id: message.id } })
      }
      case 'editMessageText':
      case 'editMessageReplyMarkup': {
        const message = this.messages.find(
          (item) => item.id === body.message_id && item.bot === bot && item.chatId === chatId,
        )
        if (message === undefined) {
          return Response.json({ ok: false, description: 'Bad Request: message to edit not found' })
        }
        const after = method === 'editMessageText' ? look : { buttons: look.buttons }
        const before = JSON.stringify(message)
        Object.assign(message, after)
        return JSON.stringify(message) === before
          ? Response.json({ ok: false, description: 'Bad Request: message is not modified' })
          : Response.json({ ok: true, result: true })
      }
      case 'answerCallbackQuery':
        this.toasts.push(body.text)
        return Response.json({ ok: true, result: true })
      default:
        throw new Error(`Метода ${method} в подмене Telegram нет`)
    }
  }
}
