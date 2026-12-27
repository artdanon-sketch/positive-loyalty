import { z } from 'zod'

/**
 * Тонкий клиент Telegram Bot API. Только те методы, которыми мы правда
 * пользуемся: узнать себя, забрать сообщения, ответить.
 *
 * ГЛАВНОЕ ПРАВИЛО ЭТОГО ФАЙЛА: ключ бота не должен утечь в сообщение об ошибке.
 * В Telegram он передаётся ЧАСТЬЮ АДРЕСА — `api.telegram.org/bot<ключ>/метод`.
 * Значит любая ошибка, которая по привычке приложит адрес запроса, разом
 * опубликует ключ в логах. Поэтому наружу отдаётся только имя метода,
 * а исходная ошибка в текст не подставляется никогда.
 */

const ORIGIN = 'https://api.telegram.org'

/** Отказ Telegram или сети. Текст безопасен для логов: адреса в нём нет. */
export class TelegramError extends Error {
  constructor(method: string, reason: string) {
    super(`Telegram: метод ${method} не выполнен (${reason})`)
    this.name = 'TelegramError'
  }
}

const Envelope = z.object({
  ok: z.boolean(),
  description: z.string().optional(),
  result: z.unknown().optional(),
})

const Me = z.object({
  id: z.number().int(),
  username: z.string().min(1),
  /** Включено ли Main Mini App: без него ссылки `t.me/<бот>?startapp` карту не откроют. */
  has_main_web_app: z.boolean().optional(),
})

const Described = z.object({ description: z.string() })
const ShortDescribed = z.object({ short_description: z.string() })

/**
 * Отправитель сообщения. `id` числовой и он же служит адресом чата
 * в личной переписке — именно поэтому вместе со входом мы получаем канал
 * доставки: писать гостю можно на тот же идентификатор.
 */
const Sender = z.object({
  id: z.number().int(),
  is_bot: z.boolean(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  username: z.string().optional(),
  /** Язык интерфейса Telegram: «ru», «en», «th», иногда с областью — «zh-hans». */
  language_code: z.string().optional(),
})

/** Человек по числовому id: нынешние ник и имя — такими их видит сам Telegram. */
const Chat = z.object({
  id: z.number().int(),
  type: z.string(),
  username: z.string().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
})

export interface TelegramPerson {
  readonly username: string | null
  readonly displayName: string | null
}

/** Отправленное сообщение: по его номеру узнаём, на что именно ответил гость. */
const Sent = z.object({ message_id: z.number().int() })

const Update = z.object({
  update_id: z.number().int(),
  message: z
    .object({
      message_id: z.number().int().optional(),
      from: Sender.optional(),
      chat: z.object({ id: z.number().int(), type: z.string() }),
      /** Когда отправлено, секунды Unix. */
      date: z.number().int().optional(),
      text: z.string().optional(),
      /** На какое сообщение гость ответил жестом «Ответить». */
      reply_to_message: Sent.optional(),
    })
    .optional(),
  /** Нажатие кнопки под сообщением бота — так гость подтверждает вход. */
  callback_query: z
    .object({
      id: z.string(),
      from: Sender,
      data: z.string().optional(),
      message: z
        .object({
          message_id: z.number().int(),
          chat: z.object({ id: z.number().int(), type: z.string() }),
        })
        .optional(),
    })
    .optional(),
})

export type TelegramUpdate = z.infer<typeof Update>

/** Кто написал или нажал. Ник здесь — от самого Telegram, а не со слов приложения. */
export const senderOf = (
  update: TelegramUpdate,
): { readonly userId: string; readonly username: string | null } | null => {
  const from = update.message?.from ?? update.callback_query?.from

  return from === undefined || from.is_bot
    ? null
    : { userId: String(from.id), username: from.username ?? null }
}

/** Команда «Запустить» с одноразовым кодом из ссылки. */
export interface TelegramStart {
  readonly updateId: number
  readonly userId: string
  readonly chatId: string
  readonly displayName: string | null
  /** Язык гостя, приведённый к четырём языкам продукта. */
  readonly locale: string
  /** Код из ссылки. `null` — гость открыл бота сам, без нашей ссылки. */
  readonly payload: string | null
}

/** Четыре языка продукта (docs/04, раздел 7). Всё прочее — русский по умолчанию. */
const SUPPORTED_LOCALES = new Set(['ru', 'en', 'th', 'zh'])

/**
 * Приводит язык Telegram к нашему.
 *
 * Telegram присылает и «ru», и «zh-hans» — берём первые две буквы. Незнакомый
 * язык не выдумываем: незнакомому гостю лучше увидеть русский, чем пустые
 * строки локализации.
 */
export const toLocale = (raw: string | null | undefined): string => {
  const short = (raw ?? '').slice(0, 2).toLowerCase()
  return SUPPORTED_LOCALES.has(short) ? short : 'ru'
}

/**
 * Разбирает обновление в команду «Запустить».
 *
 * Возвращает `null` на всём, что нас не касается: правки сообщений, сообщения
 * от других ботов, групповые чаты, любой текст кроме `/start`. Разбор вынесен
 * из клиента отдельной функцией именно затем, чтобы его можно было проверить
 * тестом, не поднимая сети.
 */
export const parseStart = (update: TelegramUpdate): TelegramStart | null => {
  const message = update.message
  if (message === undefined || message.chat.type !== 'private') {
    return null
  }

  const from = message.from
  if (from === undefined || from.is_bot) {
    return null
  }

  const text = message.text ?? ''
  // В личке команда приходит как `/start`, но Telegram допускает и форму
  // `/start@имя_бота` — она встречается, когда сообщение переслали из группы.
  const match = /^\/start(?:@\S+)?(?:\s+(\S+))?\s*$/.exec(text)
  if (match === null) {
    return null
  }

  const name = [from.first_name, from.last_name].filter((part) => part !== undefined).join(' ')

  return {
    updateId: update.update_id,
    userId: String(from.id),
    chatId: String(message.chat.id),
    displayName: name.length > 0 ? name : null,
    locale: toLocale(from.language_code),
    payload: match[1] ?? null,
  }
}

/** Обычное сообщение гостя боту — всё, что не «Запустить». */
export interface TelegramText {
  readonly updateId: number
  readonly messageId: number
  readonly userId: string
  readonly chatId: string
  /** Язык Telegram: для ответа тому, чьей карты мы не знаем. */
  readonly locale: string
  /** null — фото, голосовое, стикер: пересылаем только текст. */
  readonly text: string | null
  /** На какое сообщение бота ответил гость. */
  readonly replyTo: number | null
  /** Когда отправлено, миллисекунды Unix. null — Telegram не сказал. */
  readonly sentAt: number | null
}

/** `null` — не личное сообщение человека или команда «Запустить» (её разбирает parseStart). */
export const parseText = (update: TelegramUpdate): TelegramText | null => {
  const message = update.message
  const from = message?.from

  if (
    message?.message_id === undefined ||
    message.chat.type !== 'private' ||
    from === undefined ||
    from.is_bot ||
    /^\/start(?:@\S+)?(?:\s|$)/.test(message.text ?? '')
  ) {
    return null
  }

  const text = message.text?.trim() ?? ''

  return {
    updateId: update.update_id,
    messageId: message.message_id,
    userId: String(from.id),
    chatId: String(message.chat.id),
    locale: toLocale(from.language_code),
    text: text === '' ? null : text,
    replyTo: message.reply_to_message?.message_id ?? null,
    sentAt: message.date === undefined ? null : message.date * 1_000,
  }
}

/** Префикс данных кнопки «Это я, войти». Код попытки — после двоеточия. */
export const LOGIN_APPROVE_PREFIX = 'login:'

/** Нажатие «Это я, войти» под вопросом бота. */
export interface TelegramLoginApproval {
  readonly updateId: number
  /** Нужен, чтобы погасить «часики» на кнопке у гостя. */
  readonly callbackId: string
  /** Кто нажал. Подтверждает только тот, кто открыл ссылку. */
  readonly userId: string
  readonly chatId: string
  readonly messageId: number
  /** Код попытки входа из той же ссылки. */
  readonly nonce: string
}

/**
 * Разбирает нажатие кнопки подтверждения входа.
 *
 * `null` на всём остальном: чужие кнопки, групповые чаты, нажатия ботов,
 * данные не нашего вида. Код — тот же алфавит, что у ссылки (base64url).
 */
export const parseLoginApproval = (update: TelegramUpdate): TelegramLoginApproval | null => {
  const query = update.callback_query
  if (query === undefined || query.from.is_bot || query.message === undefined) {
    return null
  }

  if (query.message.chat.type !== 'private') {
    return null
  }

  const match = /^login:([A-Za-z0-9_-]{1,60})$/.exec(query.data ?? '')
  if (match?.[1] === undefined) {
    return null
  }

  return {
    updateId: update.update_id,
    callbackId: query.id,
    userId: String(query.from.id),
    chatId: String(query.message.chat.id),
    messageId: query.message.message_id,
    nonce: match[1],
  }
}

/** Нажатие любой кнопки под сообщением бота в личном чате. */
export interface TelegramPress {
  readonly callbackId: string
  readonly userId: string
  readonly chatId: string
  readonly messageId: number
  readonly locale: string
  readonly data: string
}

export const parsePress = (update: TelegramUpdate): TelegramPress | null => {
  const query = update.callback_query
  if (
    query?.message === undefined ||
    query.from.is_bot ||
    query.message.chat.type !== 'private' ||
    query.data === undefined
  ) {
    return null
  }
  return {
    callbackId: query.id,
    userId: String(query.from.id),
    chatId: String(query.message.chat.id),
    messageId: query.message.message_id,
    locale: toLocale(query.from.language_code),
    data: query.data,
  }
}

/** Кнопка под сообщением: вернётся нажатием или откроет карту внутри Telegram. */
export type BotButton =
  { readonly text: string; readonly data: string } | { readonly text: string; readonly url: string }

/** Сообщение с жирным и рядами кнопок. */
export interface BotMessage {
  readonly text: string
  /** Жирные куски: место и длина — в знаках JS, Telegram считает так же (UTF-16). */
  readonly bold?: ReadonlyArray<{ readonly offset: number; readonly length: number }>
  readonly keyboard?: ReadonlyArray<readonly BotButton[]>
}

/** Без рядов кнопок поле не шлём вовсе: при правке это и значит «убрать кнопки». */
const richBody = ({ text, bold = [], keyboard = [] }: BotMessage) => ({
  text,
  ...(bold.length === 0 ? {} : { entities: bold.map((part) => ({ type: 'bold', ...part })) }),
  ...(keyboard.length === 0
    ? {}
    : {
        reply_markup: {
          inline_keyboard: keyboard.map((row) =>
            row.map((button) =>
              'data' in button
                ? { text: button.text, callback_data: button.data }
                : { text: button.text, web_app: { url: button.url } },
            ),
          ),
        },
      }),
})

const sentId = (result: unknown): number | null => {
  const parsed = Sent.safeParse(result)
  return parsed.success ? parsed.data.message_id : null
}

export interface SendOptions {
  /** Сообщение придёт без звука — ночью. */
  readonly silent?: boolean
}

const quietly = ({ silent }: SendOptions): { disable_notification?: true } =>
  silent === true ? { disable_notification: true } : {}

export class TelegramApi {
  constructor(private readonly token: string) {}

  private async call(
    method: string,
    body: unknown,
    timeoutMs: number,
    external?: AbortSignal,
  ): Promise<unknown> {
    const abort = new AbortController()
    const timer = setTimeout(() => {
      abort.abort()
    }, timeoutMs)

    // Два повода прекратить ожидание: вышло время и нас остановили снаружи.
    // Без второго остановка сервиса ждала бы, пока Telegram отпустит запрос,
    // а он держит его до сорока пяти секунд — то есть каждый выкат вставал бы
    // на эту паузу.
    const signal = external === undefined ? abort.signal : AbortSignal.any([abort.signal, external])

    let response: Response

    try {
      response = await fetch(`${ORIGIN}/bot${this.token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      })
    } catch {
      // Исходную ошибку намеренно не пересказываем: в ней может оказаться
      // адрес запроса, а в адресе — ключ бота.
      throw new TelegramError(method, 'сеть недоступна или ответ не дождались')
    } finally {
      clearTimeout(timer)
    }

    let payload: unknown

    try {
      payload = await response.json()
    } catch {
      throw new TelegramError(method, `ответ ${response.status} не является JSON`)
    }

    const envelope = Envelope.safeParse(payload)

    if (!envelope.success) {
      throw new TelegramError(method, `ответ не в формате Telegram (${response.status})`)
    }

    if (!envelope.data.ok) {
      // description Telegram пишет сам и ключа в нём нет — например
      // «Unauthorized» или «Conflict: terminated by other getUpdates request».
      throw new TelegramError(method, envelope.data.description ?? `отказ ${response.status}`)
    }

    return envelope.data.result
  }

  /** Кто мы. Нужно ради имени бота: из него собирается ссылка `t.me/<имя>`. */
  async getMe(): Promise<z.infer<typeof Me>> {
    const parsed = Me.safeParse(await this.call('getMe', {}, 10_000))

    if (!parsed.success) {
      throw new TelegramError('getMe', 'в ответе нет имени бота')
    }

    return parsed.data
  }

  /**
   * Кто сейчас стоит за числовым id. `null` — Telegram его боту не показывает: человек
   * с ботом не говорил или удалил аккаунт. Сбой связи — ошибка, а не `null`: «не нашли»
   * и «не смогли спросить» — разные ответы.
   */
  async getPerson(userId: string): Promise<TelegramPerson | null> {
    let result: unknown

    try {
      result = await this.call('getChat', { chat_id: userId }, 10_000)
    } catch (error) {
      if (error instanceof TelegramError && /chat not found|user not found/i.test(error.message)) {
        return null
      }
      throw error
    }

    const chat = Chat.safeParse(result)
    if (!chat.success) {
      throw new TelegramError('getChat', 'ответ не разобран')
    }
    if (chat.data.type !== 'private' || String(chat.data.id) !== userId) {
      return null
    }

    const name = [chat.data.first_name, chat.data.last_name].filter(Boolean).join(' ').trim()
    return { username: chat.data.username ?? null, displayName: name === '' ? null : name }
  }

  /**
   * Забирает новые сообщения, ожидая до `waitSeconds` появления первого.
   *
   * `offset` — «первое ещё не разобранное». Передавая его, мы одновременно
   * подтверждаем разбор всех предыдущих: у Telegram это одно и то же действие.
   */
  async getUpdates(
    offset: number | null,
    waitSeconds: number,
    signal?: AbortSignal,
  ): Promise<TelegramUpdate[]> {
    const result = await this.call(
      'getUpdates',
      {
        ...(offset === null ? {} : { offset }),
        timeout: waitSeconds,
        // Сообщения и нажатия кнопок (подтверждение входа). Всё прочее —
        // правки, реакции, участники — нам не нужно и в очереди только мешает.
        allowed_updates: ['message', 'callback_query'],
      },
      // Ждём дольше, чем просили Telegram: разрыв по нашему таймеру раньше
      // срока превратил бы обычное затишье в поток ошибок в логе.
      (waitSeconds + 15) * 1_000,
      signal,
    )

    const parsed = z.array(Update).safeParse(result)

    if (!parsed.success) {
      throw new TelegramError('getUpdates', 'список сообщений не разобран')
    }

    return parsed.data
  }

  /**
   * Пишет гостю в чат. Ошибку не глушим: молчащий бот — это поломка входа.
   * Возвращает номер сообщения; null — Telegram принял, но номера не назвал.
   */
  async sendMessage(
    chatId: string,
    text: string,
    options: SendOptions = {},
  ): Promise<number | null> {
    return sentId(
      await this.call('sendMessage', { chat_id: chatId, text, ...quietly(options) }, 10_000),
    )
  }

  /** Вопрос с одной кнопкой, нажатие которой придёт обратно как callback_query. */
  async sendMessageWithButton(
    chatId: string,
    text: string,
    button: { readonly text: string; readonly data: string },
  ): Promise<void> {
    await this.call(
      'sendMessage',
      {
        chat_id: chatId,
        text,
        reply_markup: { inline_keyboard: [[{ text: button.text, callback_data: button.data }]] },
      },
      10_000,
    )
  }

  /** Сообщение с жирным и рядами кнопок. */
  async sendRich(chatId: string, message: BotMessage): Promise<number | null> {
    return sentId(await this.call('sendMessage', { chat_id: chatId, ...richBody(message) }, 10_000))
  }

  /** То же на месте прежнего. Второе нажатие ничего не меняет — это не ошибка. */
  async editRich(chatId: string, messageId: number, message: BotMessage): Promise<void> {
    await this.unlessSame(
      this.call(
        'editMessageText',
        { chat_id: chatId, message_id: messageId, ...richBody(message) },
        10_000,
      ),
    )
  }

  /** Убрать кнопки, оставив текст. */
  async removeButtons(chatId: string, messageId: number): Promise<void> {
    await this.unlessSame(
      this.call('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId }, 10_000),
    )
  }

  /** Попросить ответ текстом: у гостя сразу открывается «Ответить» на это сообщение. */
  async askReply(chatId: string, text: string): Promise<number | null> {
    return sentId(
      await this.call(
        'sendMessage',
        { chat_id: chatId, text, reply_markup: { force_reply: true } },
        10_000,
      ),
    )
  }

  private async unlessSame(call: Promise<unknown>): Promise<void> {
    try {
      await call
    } catch (error) {
      if (!(error instanceof TelegramError && error.message.includes('not modified'))) {
        throw error
      }
    }
  }

  /** Гасит «часики» на нажатой кнопке и, если нужно, показывает короткую подсказку. */
  async answerCallbackQuery(callbackId: string, text?: string): Promise<void> {
    await this.call(
      'answerCallbackQuery',
      { callback_query_id: callbackId, ...(text === undefined ? {} : { text }) },
      10_000,
    )
  }

  /**
   * Заменяет текст сообщения и убирает прежнюю кнопку: нажать второй раз нельзя.
   * С `card` на её место встаёт кнопка, открывающая карту внутри Telegram.
   */
  async editMessageText(
    chatId: string,
    messageId: number,
    text: string,
    card?: { readonly text: string; readonly url: string },
  ): Promise<void> {
    await this.call(
      'editMessageText',
      {
        chat_id: chatId,
        message_id: messageId,
        text,
        ...(card === undefined
          ? {}
          : {
              reply_markup: {
                inline_keyboard: [[{ text: card.text, web_app: { url: card.url } }]],
              },
            }),
      },
      10_000,
    )
  }

  /**
   * Кнопка рядом со скрепкой, открывающая карту гостя внутри Telegram.
   *
   * Ставится один раз на бота и живёт у всех, кто его открыл, — это и есть
   * «ярлык приложения», только устанавливать ничего не нужно.
   */
  async setMenuButton(text: string, url: string): Promise<void> {
    await this.call(
      'setChatMenuButton',
      { menu_button: { type: 'web_app', text, web_app: { url } } },
      10_000,
    )
  }

  /** Описание бота на языке: его видят до «Начать». Пусто — не задано. */
  async getDescription(language: string): Promise<string> {
    const body = { language_code: language }
    return Described.parse(await this.call('getMyDescription', body, 10_000)).description
  }

  async setDescription(language: string, description: string): Promise<void> {
    await this.call('setMyDescription', { language_code: language, description }, 10_000)
  }

  /** Строка в профиле бота и под ссылкой, которой им поделились. */
  async getShortDescription(language: string): Promise<string> {
    const body = { language_code: language }
    const result = await this.call('getMyShortDescription', body, 10_000)
    return ShortDescribed.parse(result).short_description
  }

  async setShortDescription(language: string, about: string): Promise<void> {
    const body = { language_code: language, short_description: about }
    await this.call('setMyShortDescription', body, 10_000)
  }

  /** Сообщение с кнопкой-ссылкой: открывается у Telegram, а не внутри этого бота. */
  async sendMessageWithLink(
    chatId: string,
    text: string,
    button: { readonly text: string; readonly url: string },
  ): Promise<void> {
    await this.call(
      'sendMessage',
      { chat_id: chatId, text, reply_markup: { inline_keyboard: [[button]] } },
      10_000,
    )
  }

  /**
   * Сообщение с кнопкой, открывающей карту.
   *
   * Рассылка без такой кнопки заставляет гостя искать бота в списке чатов —
   * а он читает сообщение ровно в этот момент и ровно в этом окне.
   */
  async sendMessageWithCard(
    chatId: string,
    text: string,
    button: { readonly text: string; readonly url: string },
    options: SendOptions = {},
  ): Promise<number | null> {
    return sentId(
      await this.call(
        'sendMessage',
        {
          chat_id: chatId,
          text,
          reply_markup: {
            inline_keyboard: [[{ text: button.text, web_app: { url: button.url } }]],
          },
          ...quietly(options),
        },
        10_000,
      ),
    )
  }
}
