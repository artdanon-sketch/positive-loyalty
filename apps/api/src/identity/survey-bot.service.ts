import { Injectable, Logger } from '@nestjs/common'
import {
  SURVEY_BUTTONS,
  SURVEY_OWN_ANSWER_MAX,
  SURVEY_WORDS,
  surveyLocale,
} from '@positive/contracts'
import type { SurveyAnswerInput } from '@positive/contracts'

import { getEnv } from '../common/config/env'
import { PrismaService } from '../core/prisma.service'
import type { SurveyChat } from '../generated/prisma/client'
import { SurveyAnswersService } from '../surveys/survey-answers.service'
import {
  SHARED_BOT,
  SurveyChatsService,
  type ChatKey,
  type ChatSlot,
} from '../surveys/survey-chats.service'
import type { SurveyStep } from '../surveys/survey-step'
import { looksLikeTestCode, readTestCode } from '../surveys/survey-test-code'
import { SurveyTestService } from '../surveys/survey-test.service'
import { voiceOf } from '../surveys/survey-voice'

import {
  asksQuestion,
  mutedMessage,
  postponedMessage,
  readSurveyButton,
  surveyMessage,
  type SurveyButtonData,
  type SurveyScreen,
} from './survey-message'
import { botMark, mainLine, type SharedLine } from './shared-bots'
import { parsePress, parseStart, parseText } from './telegram-api'
import type {
  BotMessage,
  TelegramApi,
  TelegramPress,
  TelegramStart,
  TelegramText,
  TelegramUpdate,
} from './telegram-api'
import { TelegramBotService } from './telegram-bot.service'

/**
 * Опрос в Telegram: нажатия, свой ответ, проба. docs/02, раздел 5.22.
 *
 * ГОСТЬ — ТОТ, КТО НАЖАЛ, а не тот, кому писали: сообщение могли переслать, а карты — слить.
 *
 * ПРАВИЛА ОПРОСА ЗДЕСЬ НЕ ЖИВУТ. Принят ли ответ и что дальше, решает `SurveyAnswersService`
 * (у пробы — `SurveyTestService`); отсюда — только показать.
 *
 * СВОЙ ОТВЕТ — ТОЛЬКО ОТВЕТОМ НА СООБЩЕНИЕ БОТА. Остальные слова гостя идут в переписку с
 * заведением: принять «буду в семь» за ответ на вопрос хуже, чем попросить ответить ещё раз.
 */

/** Через какого бота идёт разговор. */
interface Line {
  readonly bot: string
  readonly api: TelegramApi
  /** Бот заведения: гостя он знает ещё и по чату. */
  readonly tenantId: string | null
}

const COMMAND = /^\/\w+/

@Injectable()
export class SurveyBotService {
  private readonly logger = new Logger(SurveyBotService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly answers: SurveyAnswersService,
    private readonly tests: SurveyTestService,
    private readonly chats: SurveyChatsService,
    private readonly bot: TelegramBotService,
  ) {}

  /** Обновление общего бота. true — оно про опрос, дальше разбирать нечего. */
  async fromShared(
    update: TelegramUpdate,
    now = new Date(),
    { api, former }: SharedLine = mainLine(this.bot),
  ): Promise<boolean> {
    const line: Line = { bot: botMark(SHARED_BOT, former), api, tenantId: null }
    const start = parseStart(update)
    if (start !== null) {
      if (!looksLikeTestCode(start.payload)) {
        return false
      }
      await this.startTest(line, start, start.payload, now)
      return true
    }
    return this.take(line, update)
  }

  /** Обновление бота заведения. */
  async fromVenue(tenantId: string, api: TelegramApi, update: TelegramUpdate): Promise<boolean> {
    const taken = await this.take({ bot: tenantId, api, tenantId }, update)
    const chatId = (parseText(update) ?? parsePress(update))?.chatId
    if (taken && chatId !== undefined) {
      // Отвечает — значит, разблокировал: до переписки, которая это отмечает, ответ не дойдёт.
      await this.prisma.forTenant(tenantId, (tx) =>
        tx.venueBotChat.updateMany({
          where: { tenantId, chatId, blockedAt: { not: null } },
          data: { blockedAt: null },
        }),
      )
    }
    return taken
  }

  private async take(line: Line, update: TelegramUpdate): Promise<boolean> {
    const words = parseText(update)
    if (words !== null) {
      return this.reply(line, words)
    }
    const press = parsePress(update)
    const button = press === null ? null : readSurveyButton(press.data)
    if (press === null || button === null) {
      return false
    }
    await this.press(line, press, button)
    return true
  }

  private async press(line: Line, press: TelegramPress, button: SurveyButtonData): Promise<void> {
    const words = SURVEY_WORDS[surveyLocale(press.locale)]
    let toast: string | undefined
    try {
      const key = await this.keyOf(line, press, button)
      toast =
        key === null
          ? button.slot === 'TEST'
            ? words.testExpired
            : words.notYours
          : await this.act(line, press, button, key)
    } catch (error) {
      this.warn('Нажатие в опросе не разобрано', error)
      toast = words.failed
    }
    try {
      await line.api.answerCallbackQuery(press.callbackId, toast)
    } catch (error) {
      this.warn('Кнопка опроса осталась без ответа', error)
    }
  }

  /** Сделать, что просит кнопка, и перерисовать сообщение. Возвращает подсказку над кнопкой. */
  private async act(
    line: Line,
    press: TelegramPress,
    { position, action, value }: SurveyButtonData,
    key: ChatKey,
  ): Promise<string | undefined> {
    const draw = async (step: SurveyStep, withoutGift?: true): Promise<void> => {
      const screen = await this.screen(line, key, step, withoutGift)
      await this.redraw(line, press, key, screen)
    }
    const answer = async (input: Omit<SurveyAnswerInput, 'position'>): Promise<void> => {
      const chat = await this.chats.find(key.guestId, key.surveyId, key.slot)
      await draw(
        await this.answer(key, {
          ...input,
          position,
          ...(chat?.withoutGift === true ? { withoutGift: true } : {}),
        }),
      )
    }

    switch (action) {
      case 'o':
        await answer({ optionIds: [value] })
        return
      case 'r':
        await answer({ rating: value })
        return
      case 'm':
      case 'u': {
        const step = await this.current(key)
        if (step.question?.position === position) {
          await this.chats.mark(key, position, value, action === 'm')
        }
        await draw(step)
        return
      }
      case 'd': {
        const chat = await this.chats.find(key.guestId, key.surveyId, key.slot)
        const marks = chat?.position === position ? chat.marks : []
        const step = await this.current(key)
        if (step.question?.position !== position) {
          await draw(step)
          return
        }
        if (marks.length === 0) {
          return SURVEY_WORDS[(await this.screen(line, key, step)).voice.locale].pickOne
        }
        await answer({ optionIds: marks })
        return
      }
      case 'w': {
        const step = await this.current(key)
        const screen = await this.screen(line, key, step)
        if (step.question?.position !== position || !step.question.allowOwn) {
          await this.redraw(line, press, key, screen)
          return
        }
        await this.ask(
          line,
          press.chatId,
          key,
          position,
          SURVEY_WORDS[screen.voice.locale].writeOwn,
        )
        return
      }
      case 'n':
        await draw(
          key.slot === 'TEST'
            ? await this.tests.decline(key)
            : await this.answers.decline(key.guestId, key.surveyId),
        )
        return
      case 'g':
        await draw(await this.current(key), true)
        return
      case 'l': {
        const screen = await this.screen(line, key, await this.current(key))
        await line.api.editRich(
          press.chatId,
          press.messageId,
          screen.step.outcome === 'GIFTS_OVER' ? postponedMessage(screen) : surveyMessage(screen),
        )
        return
      }
      case 'x':
      case 'y': {
        if (key.slot === 'LIVE') {
          await this.answers.setOptOut(key.guestId, action === 'x')
        }
        const screen = await this.screen(line, key, await this.current(key))
        await line.api.editRich(press.chatId, press.messageId, mutedMessage(screen, action === 'x'))
        return
      }
    }
  }

  /** Слова гостя. false — это не ответ на вопрос, а сообщение заведению. */
  private async reply(line: Line, message: TelegramText): Promise<boolean> {
    if (message.replyTo === null || COMMAND.test(message.text ?? '')) {
      return false
    }

    try {
      const found = await this.chats.asked(
        await this.people(line, message),
        line.bot,
        message.replyTo,
      )
      return found !== null && (await this.own(line, message, found))
    } catch (error) {
      // Ответ на просьбу бота в переписке заведения был бы непонятен, а молчание — обманом.
      this.warn('Свой ответ в опросе не записан', error)
      await line.api
        .sendMessage(message.chatId, SURVEY_WORDS[surveyLocale(message.locale)].failed)
        .catch(() => undefined)
      return true
    }
  }

  private async own(
    line: Line,
    message: TelegramText,
    found: { chat: SurveyChat; position: number; prompted: boolean },
  ): Promise<boolean> {
    const { chat, position, prompted } = found
    const key: ChatKey = {
      surveyId: chat.surveyId,
      guestId: chat.guestId,
      tenantId: chat.tenantId,
      slot: chat.slot as ChatSlot,
      bot: line.bot,
    }
    const step = await this.current(key)
    // Telegram повторяет обновление, которое мы не успели подтвердить: ответ уже записан.
    const again = chat.lastReplyId === message.messageId

    if (step.question?.position !== position || !step.question.allowOwn) {
      if (again && chat.position <= position) {
        await this.follow(line, message.chatId, key, chat, step)
      }
      // Опрос ушёл вперёд — эти слова уже не ответ, а сообщение заведению.
      return again
    }

    const { text } = message
    if (text === null || text.length > SURVEY_OWN_ANSWER_MAX) {
      if (!prompted && text === null) {
        return false
      }
      const words = SURVEY_WORDS[(await this.screen(line, key, step)).voice.locale]
      const again = text === null ? words.ownTextOnly : words.ownTooLong
      await this.ask(line, message.chatId, key, position, again)
      return true
    }

    // Сначала «этот ответ я видел», потом сам ответ: упади мы между ними — повтор допишет.
    await this.chats.replied(key, message.messageId)
    const marks =
      step.question.kind === 'MULTI' && chat.position === position && chat.marks.length > 0
        ? { optionIds: chat.marks }
        : {}
    const next = await this.answer(key, {
      position,
      text,
      ...marks,
      ...(chat.withoutGift ? { withoutGift: true } : {}),
    })
    await this.follow(line, message.chatId, key, chat, next)
    return true
  }

  /** После слов гостя — новым сообщением: прежний вопрос уехал вверх, кнопки там ни к чему. */
  private async follow(
    line: Line,
    chatId: string,
    key: ChatKey,
    chat: SurveyChat,
    step: SurveyStep,
  ): Promise<void> {
    if (chat.messageId !== null) {
      await line.api.removeButtons(chatId, chat.messageId).catch((error: unknown) => {
        this.warn('Кнопки прежнего вопроса остались', error)
      })
    }
    const screen = await this.screen(line, key, step)
    const messageId = await line.api.sendRich(chatId, surveyMessage(screen))
    await this.settled(key, screen, messageId)
  }

  private async redraw(
    line: Line,
    press: TelegramPress,
    key: ChatKey,
    screen: SurveyScreen,
  ): Promise<void> {
    await line.api.editRich(press.chatId, press.messageId, surveyMessage(screen))
    await this.settled(key, screen, press.messageId)
  }

  /** Запомнить, что на экране; прочёл «подарок у вас» — фону писать об этом не нужно. */
  private async settled(
    key: ChatKey,
    { step, withoutGift }: SurveyScreen,
    messageId: number | null,
  ): Promise<void> {
    await this.chats.shown(key, {
      messageId,
      position: step.question?.position ?? step.total,
      ...(withoutGift ? { withoutGift } : {}),
    })
    if (key.slot === 'LIVE' && step.outcome === 'DONE') {
      await this.answers.told(step)
    }
  }

  private async ask(
    line: Line,
    chatId: string,
    key: ChatKey,
    position: number,
    text: string,
  ): Promise<void> {
    const messageId = await line.api.askReply(chatId, text)
    if (messageId !== null) {
      await this.chats.prompted(key, messageId, position)
    }
  }

  private current(key: ChatKey): Promise<SurveyStep> {
    return key.slot === 'TEST'
      ? this.tests.current(key)
      : this.answers.current(key.guestId, key.surveyId)
  }

  private answer(key: ChatKey, input: SurveyAnswerInput): Promise<SurveyStep> {
    return key.slot === 'TEST'
      ? this.tests.answer(key, input)
      : this.answers.answer(key.guestId, key.surveyId, input)
  }

  private async screen(
    line: Line,
    key: ChatKey,
    step: SurveyStep,
    agreed?: true,
  ): Promise<SurveyScreen> {
    const chat = await this.chats.find(key.guestId, key.surveyId, key.slot)
    const voice = await this.prisma.$transaction((tx) =>
      voiceOf(tx, key.surveyId, step.tenantId ?? key.tenantId, step.guestId ?? key.guestId),
    )
    const withoutGift = agreed === true || chat?.withoutGift === true
    const app = getEnv().guestAppUrl
    return {
      surveyId: key.surveyId,
      slot: key.slot,
      step,
      voice,
      marks: chat !== null && chat.position === step.question?.position ? chat.marks : [],
      withoutGift: withoutGift && asksQuestion(step, true),
      // Внутри бота заведения карта гостя не узнает: вход держится на ключе общего бота.
      card: line.tenantId === null && app !== '' ? app : null,
    }
  }

  /** Чей это опрос из тех, кем может быть нажавший. */
  private async keyOf(
    line: Line,
    press: TelegramPress,
    { surveyId, slot }: SurveyButtonData,
  ): Promise<ChatKey | null> {
    const keys: Array<{ key: ChatKey; here: boolean }> = []
    for (const guestId of await this.people(line, press)) {
      const chat = await this.chats.find(guestId, surveyId, slot)
      const here = chat?.messageId === press.messageId && chat.bot === line.bot
      if (slot === 'TEST') {
        if (chat !== null) {
          const { tenantId } = chat
          keys.push({
            key: { surveyId, guestId: chat.guestId, tenantId, slot, bot: line.bot },
            here,
          })
        }
        continue
      }
      const seat = await this.answers.seat(guestId, surveyId)
      if (seat !== null) {
        keys.push({ key: { surveyId, slot, bot: line.bot, ...seat }, here })
      }
    }
    return (keys.find((item) => item.here) ?? keys[0])?.key ?? null
  }

  /** Карты, которые связаны с этим аккаунтом Telegram. */
  private async people(
    line: Line,
    { userId, chatId }: { readonly userId: string; readonly chatId: string },
  ): Promise<string[]> {
    const { tenantId } = line
    const identity = await this.prisma.guestIdentity.findFirst({
      where: { provider: 'TELEGRAM', externalId: userId },
      select: { guestId: true },
    })
    const chats =
      tenantId === null
        ? []
        : await this.prisma.forTenant(tenantId, (tx) =>
            tx.venueBotChat.findMany({
              where: { tenantId, chatId },
              orderBy: { startedAt: 'desc' },
              select: { guestId: true },
            }),
          )
    return [...new Set([...(identity === null ? [] : [identity]), ...chats].map((r) => r.guestId))]
  }

  /** Сотрудник открыл ссылку «Отправить себе на пробу». */
  private async startTest(
    line: Line,
    start: TelegramStart,
    code: string,
    now: Date,
  ): Promise<void> {
    const { chatId } = start
    const { api } = line
    const locale = surveyLocale(start.locale)
    const words = SURVEY_WORDS[locale]
    const say = async (message: BotMessage): Promise<void> => {
      await api.sendRich(chatId, message)
    }

    try {
      const test = readTestCode(code, now)
      if (test === null) {
        await say({ text: words.testExpired })
        return
      }
      const [guestId] = await this.people(line, start)
      if (guestId === undefined) {
        const app = getEnv().guestAppUrl
        await say({
          text: words.testNeedsCard,
          keyboard: app === '' ? [] : [[{ text: SURVEY_BUTTONS[locale].card, url: app }]],
        })
        return
      }

      const key: ChatKey = { ...test, guestId, slot: 'TEST', bot: line.bot }
      const step = await this.tests.begin(key)
      if (step.question === null) {
        await say({ text: words.testExpired })
        return
      }
      const screen = await this.screen(line, key, step)
      await this.settled(key, screen, await api.sendRich(chatId, surveyMessage(screen)))
    } catch (error) {
      this.warn('Проба опроса не отправлена', error)
      await say({ text: words.failed }).catch(() => undefined)
    }
  }

  private warn(what: string, error: unknown): void {
    this.logger.warn(`${what}: ${error instanceof Error ? error.message : 'неизвестно'}`)
  }
}
