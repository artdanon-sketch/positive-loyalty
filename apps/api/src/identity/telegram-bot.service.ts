import { Injectable, Logger } from '@nestjs/common'

import { sharedTokens } from './shared-bots'
import { TelegramApi } from './telegram-api'
import type { TelegramPerson } from './telegram-api'

/**
 * Один бот на всё приложение: и вход, и — в будущем — доставка кодов
 * и уведомлений. Отдельный провайдер нужен ровно затем, чтобы ключ бота
 * читался в одном месте, а имя бота спрашивалось у Telegram один раз.
 *
 * ПОЧЕМУ ИМЯ БОТА НЕ ОТДЕЛЬНАЯ ПЕРЕМЕННАЯ ОКРУЖЕНИЯ. Оно однозначно следует
 * из ключа, и Telegram отдаёт его сам. Лишняя переменная — это лишний шанс
 * ошибиться: разъехавшись с ключом, она дала бы ссылку на чужого бота,
 * причём внешне рабочую.
 *
 * НА ВРЕМЯ ПЕРЕЕЗДА БОТОВ ДВА (shared-bots.ts). Имя и `api` — всегда у основного: новые ссылки
 * и QR ведут только в него.
 */
@Injectable()
export class TelegramBotService {
  private readonly logger = new Logger(TelegramBotService.name)
  private cachedUsername: string | null = null
  private pending: Promise<string> | null = null
  private silentUntil = 0

  /** Ключ не задан — вход через Telegram выключен целиком, а не «наполовину». */
  get enabled(): boolean {
    return sharedTokens().main !== ''
  }

  get api(): TelegramApi {
    const token = sharedTokens().main
    if (token === '') {
      throw new Error('TELEGRAM_BOT_TOKEN не задан: обращаться к Telegram нечем')
    }
    return new TelegramApi(token)
  }

  /** Прежний бот, пока идёт переезд. null — бот один. */
  get former(): TelegramApi | null {
    const token = sharedTokens().former
    return token === '' ? null : new TelegramApi(token)
  }

  /** Кто стоит за числовым id. Новый бот не знает тех, кто в нём не был, — их знает прежний. */
  async person(userId: string): Promise<TelegramPerson | null> {
    return (await this.api.getPerson(userId)) ?? (await this.former?.getPerson(userId)) ?? null
  }

  /**
   * Имя бота для ссылки `t.me/<имя>`. Спрашивается у Telegram один раз
   * и запоминается: оно не меняется, пока владелец сам его не сменит.
   *
   * Параллельные вызовы разделяют одно обещание — иначе первый же наплыв
   * входов превратился бы в десяток одинаковых запросов к Telegram.
   */
  async username(): Promise<string> {
    if (this.cachedUsername !== null) {
      return this.cachedUsername
    }

    this.pending ??= this.api
      .getMe()
      .then((me) => {
        this.cachedUsername = me.username
        this.logger.log(`Бот Telegram опознан: @${me.username}`)
        return me.username
      })
      .finally(() => {
        // Неудачу не кэшируем: следующий вход должен попробовать заново.
        this.pending = null
      })

    return this.pending
  }

  /** То же имя для ссылок, которые показывают, только если они работают: иначе null. */
  async usernameOrNull(): Promise<string | null> {
    if (!this.enabled || Date.now() < this.silentUntil) {
      return null
    }

    try {
      return await this.username()
    } catch (error) {
      // Минуту не спрашиваем: страница по ссылке ждёт ответа, а Telegram молчит до 10 секунд.
      this.silentUntil = Date.now() + 60_000
      this.logger.warn(
        `Имя бота не получено: ${error instanceof Error ? error.message : 'неизвестно'}`,
      )
      return null
    }
  }
}
