import { Injectable, Logger } from '@nestjs/common'
import type { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common'
import { decodeTelegramStart } from '@positive/contracts'

import { getEnv } from '../common/config/env'
import { VisitCardService } from '../core/visit-card.service'

import { DialogBotService } from './dialog-bot.service'
import { SurveyBotService } from './survey-bot.service'
import { parseLoginApproval, parseStart, parseText, senderOf } from './telegram-api'
import type { TelegramUpdate } from './telegram-api'
import { TelegramBotService } from './telegram-bot.service'
import { TelegramUsernameService } from './telegram-username.service'
import { TelegramLoginService } from './telegram-login.service'
import { inviteWelcome } from './telegram-welcome'

/**
 * Разбор сообщений бота: единственное место, где мы узнаём, что гость нажал
 * «Запустить».
 *
 * ПОЧЕМУ МЫ СПРАШИВАЕМ TELEGRAM, А НЕ ОН НАС. У Telegram есть два способа
 * доставки: вебхук (он стучится к нам) и опрос (мы держим открытый запрос
 * и ждём). Выбран опрос, и вот почему:
 *
 * - Вебхук требует, чтобы мы знали и настроили СВОЙ публичный адрес. Это ещё
 *   одна переменная окружения, которая молча разъедется при переезде сервера,
 *   и отказ будет тихим: бот просто перестанет отвечать.
 * - Вебхук не работает на машине разработчика без туннеля наружу. Опрос
 *   работает одинаково и локально, и на сервере — то есть проверить вход
 *   можно там же, где пишется код.
 *
 * ЦЕНА. Опрос держит одно постоянное соединение с Telegram и требует, чтобы
 * процесс был ОДИН: два одновременных опроса одного бота Telegram отвергает
 * ошибкой «Conflict». Сегодня API работает в один процесс. Когда их станет
 * несколько, разбор переедет в воркер (docs/01, раздел 6) или на вебхук —
 * менять придётся этот файл, и только его.
 */

/** Сколько Telegram держит наш запрос, если сообщений нет. */
const WAIT_SECONDS = 30
/** Старше этого на сообщение не отвечаем: столько живёт попытка входа. */
const STALE_MS = 5 * 60_000
/** Пауза после сбоя. Растёт до минуты, чтобы не молотить лог при поломке. */
const RETRY_MIN_MS = 2_000
const RETRY_MAX_MS = 60_000

@Injectable()
export class TelegramUpdatesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TelegramUpdatesService.name)
  private running = false
  private loop: Promise<void> | null = null
  private readonly stop = new AbortController()

  constructor(
    private readonly bot: TelegramBotService,
    private readonly login: TelegramLoginService,
    private readonly dialogs: DialogBotService,
    private readonly surveys: SurveyBotService,
    private readonly usernames: TelegramUsernameService,
    private readonly visits: VisitCardService,
  ) {}

  onApplicationBootstrap(): void {
    if (getEnv().nodeEnv === 'test') {
      // В тестах фоновых соединений с внешним миром не открываем: они
      // переживут тест и превратят набор в мигающий.
      return
    }

    if (!this.bot.enabled) {
      this.logger.log('Вход через Telegram выключен: TELEGRAM_BOT_TOKEN не задан')
      return
    }

    this.running = true
    this.loop = this.run()
    void this.showCardButton()
  }

  /**
   * Кнопка «Моя карта» рядом со скрепкой — у всех, кто открыл бота.
   *
   * Ставится на старте, а не при каждом сообщении: настройка живёт у бота
   * целиком, а не у отдельного чата. Не вышло — не беда: бот продолжает
   * работать, гость открывает карту ссылкой, как раньше.
   */
  private async showCardButton(): Promise<void> {
    const url = getEnv().guestAppUrl

    if (url === '') {
      this.logger.log('Кнопка «Моя карта» не выставлена: GUEST_APP_URL не задан')
      return
    }

    try {
      await this.bot.api.setMenuButton('Моя карта', url)
      this.logger.log('Кнопка «Моя карта» выставлена боту')
    } catch (error) {
      this.logger.warn(
        `Кнопку «Моя карта» выставить не удалось: ${error instanceof Error ? error.message : 'неизвестно'}`,
      )
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.running = false
    // Обрываем ожидание немедленно: Telegram держит запрос до сорока пяти
    // секунд, и без обрыва каждый выкат вставал бы на эту паузу.
    this.stop.abort()
    // Но завершения круга дожидаемся: иначе процесс погасят посреди разбора
    // сообщения, и гость останется с подтверждением, о котором никто не узнал.
    await this.loop
  }

  private async pause(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms))
  }

  /**
   * Кнопка «Открыть карту» под ответом бота.
   *
   * ЗАЧЕМ. Владелец 16.12.2026: «нажимаю запустить бота и подтверждаю что я это я но так надо
   * сделать дважды». По журналу первый вход срабатывал — в браузере, откуда пришли. Но бот
   * говорил «возвращайтесь», человек оставался в Telegram, открывал карту там — а это другое
   * место со своей памятью, и вход просили снова. Внутри Telegram карта узнаёт гостя сама,
   * поэтому ведём его туда одним нажатием.
   */
  private cardButton(): { readonly text: string; readonly url: string } | undefined {
    const url = getEnv().guestAppUrl

    return url === '' ? undefined : { text: 'Открыть карту', url }
  }

  /** Зовут ли в заведение без баллов. Не прочиталось — прежний текст: ответить важнее. */
  private async withoutPoints(payload: string | null): Promise<boolean> {
    const start = decodeTelegramStart(payload)
    if (start === null) {
      return false
    }
    const card = await this.visits.ofVenue(start.tenantId).catch(() => null)
    return card?.withPoints === false
  }

  /** Открыто для теста: разбор одного сообщения без соединения с Telegram. */
  async handle(update: TelegramUpdate, now = Date.now()): Promise<void> {
    const sender = senderOf(update)
    if (sender !== null) {
      await this.usernames.remember(sender.userId, sender.username)
    }

    // Опрос — первым: ответ на его вопрос не должен уйти в переписку. Остальное он не берёт.
    if (await this.surveys.fromShared(update, new Date(now))) {
      return
    }

    // Слова гостя заведению не стареют: накопленное за выкладку передаём целиком.
    const words = parseText(update)
    if (words !== null) {
      await this.dialogs.fromShared(words)
      return
    }

    const start = parseStart(update)

    // Приглашение друга или табличка (`t.me/<бот>?start=<заведение>_ref_<код>`): в базе
    // ничего не пишем — приглашение едет в адресе кнопки и принимается картой после входа.
    const welcome =
      start === null
        ? null
        : inviteWelcome(
            start.payload,
            getEnv().guestAppUrl,
            await this.withoutPoints(start.payload),
          )

    // Накопленное, пока сервер был выключен. Выкладка длится секунды, и нажавший в них
    // «Запустить» обязан получить ответ; а старше попытки входа (пять минут) отвечать незачем.
    // Приглашение не стареет: друг без ответа остался бы без кнопки карты и без приглашения.
    const sentAt = update.message?.date
    if (welcome === null && sentAt !== undefined && now - sentAt * 1_000 > STALE_MS) {
      return
    }

    if (start !== null && welcome !== null) {
      try {
        if (welcome.url === null) {
          await this.bot.api.sendMessage(start.chatId, welcome.text)
        } else {
          await this.bot.api.sendMessageWithCard(start.chatId, welcome.text, {
            text: 'Открыть карту',
            url: welcome.url,
          })
        }
      } catch (error) {
        this.logger.warn(
          `Не удалось ответить на приглашение в Telegram: ${error instanceof Error ? error.message : 'неизвестно'}`,
        )
      }
      return
    }

    if (start !== null) {
      const reply = await this.login.confirm(start)
      const card = this.cardButton()

      try {
        if (reply.approveData === null && card !== undefined) {
          await this.bot.api.sendMessageWithCard(start.chatId, reply.text, card)
        } else if (reply.approveData === null) {
          await this.bot.api.sendMessage(start.chatId, reply.text)
        } else {
          await this.bot.api.sendMessageWithButton(start.chatId, reply.text, {
            text: reply.approveLabel,
            data: reply.approveData,
          })
        }
      } catch (error) {
        // Без вопроса с кнопкой вход не подтвердится — гость начнёт заново.
        // Это неприятно, но не повод останавливать разбор очереди.
        this.logger.warn(
          `Не удалось ответить гостю в Telegram: ${error instanceof Error ? error.message : 'неизвестно'}`,
        )
      }
      return
    }

    const approval = parseLoginApproval(update)

    if (approval === null) {
      return
    }

    const { text, approved } = await this.login.approve(approval)

    try {
      await this.bot.api.answerCallbackQuery(approval.callbackId)
      // Кнопку убираем вместе с вопросом: второе нажатие ни к чему.
      await this.bot.api.editMessageText(
        approval.chatId,
        approval.messageId,
        text,
        approved ? this.cardButton() : undefined,
      )
    } catch (error) {
      // Вход уже подтверждён (или отклонён) в базе; молчание бота его не меняет.
      this.logger.warn(
        `Не удалось ответить на кнопку в Telegram: ${error instanceof Error ? error.message : 'неизвестно'}`,
      )
    }
  }

  private async run(): Promise<void> {
    let offset: number | null = null
    let retry = RETRY_MIN_MS

    this.logger.log('Разбор сообщений Telegram запущен')

    while (this.running) {
      try {
        const updates = await this.bot.api.getUpdates(offset, WAIT_SECONDS, this.stop.signal)
        retry = RETRY_MIN_MS

        for (const update of updates) {
          // Сдвигаем указатель ДО разбора: сообщение, на котором мы споткнулись,
          // не должно возвращаться бесконечно и блокировать всю очередь.
          offset = update.update_id + 1

          try {
            await this.handle(update)
          } catch (error) {
            this.logger.error(
              `Сообщение Telegram не разобрано: ${error instanceof Error ? error.message : 'неизвестно'}`,
            )
          }
        }
      } catch (error) {
        if (!this.running) {
          break
        }

        this.logger.warn(
          `Разбор сообщений Telegram прерван: ${error instanceof Error ? error.message : 'неизвестно'}`,
        )
        await this.pause(retry)
        retry = Math.min(retry * 2, RETRY_MAX_MS)
      }
    }

    this.logger.log('Разбор сообщений Telegram остановлен')
  }
}
