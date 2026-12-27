import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

import { BadRequestException, Injectable, Logger, UnauthorizedException } from '@nestjs/common'
import type {
  GuestAuthResult,
  TelegramClaimResult,
  TelegramLoginStartResult,
  CardMergeMode,
  GuestLinkLoginResult,
} from '@positive/contracts'

import { getEnv } from '../common/config/env'
import { PrismaService } from '../core/prisma.service'

import { GuestAuthService } from './guest-auth.service'
import { TelegramBotService } from './telegram-bot.service'
import { TelegramUsernameService } from './telegram-username.service'
import { verifySharedInitData } from './shared-bots'
import type { TelegramMiniAppUser } from './telegram-init-data'
import { LOGIN_APPROVE_PREFIX, toLocale } from './telegram-api'
import { movedMessage } from './telegram-moved'
import { NEW_GUEST_WELCOME } from './telegram-welcome'
import type { TelegramLoginApproval, TelegramStart } from './telegram-api'

/**
 * Вход через Telegram: трёхсторонний обмен, описанный в контракте
 * `TelegramLoginStartResult`.
 *
 *   приложение  ->  «начинаю вход»        ->  сервер выдаёт ссылку
 *   гость       ->  нажимает «Запустить»  ->  бот сообщает серверу, кто это
 *   приложение  ->  «уже?» ... «уже?»     ->  сервер отдаёт сессию, один раз
 *
 * ПОЧЕМУ ПРИЛОЖЕНИЕ СПРАШИВАЕТ, А НЕ СЕРВЕР СООБЩАЕТ. Подтверждение приходит
 * с ДРУГОГО устройства: гость может открыть ссылку на телефоне, а входить
 * на планшете. Толкать результат некуда — соединения с тем, кто начал вход,
 * может уже не быть. Опрос раз в пару секунд на пять минут — это ничтожная
 * нагрузка и никакой новой инфраструктуры.
 */

/** Пять минут — столько же, сколько живёт код подтверждения (docs/02, 1.1). */
const LOGIN_TTL_SECONDS = 300
/** Реже спрашивать незачем, чаще — не нужно. */
const POLL_AFTER_SECONDS = 2

/**
 * Сколько входов можно начать с одного адреса за десять минут.
 *
 * Ограничение здесь не про безопасность гостя, а про наш ресурс: эндпоинт
 * публичный и создаёт строку в базе (OWASP API4, docs/05 раздел 4). Порог
 * заведомо выше любого человеческого поведения — гость, у которого не вышло
 * с третьего раза, пойдёт входить другим способом, а не двадцатым.
 */
const START_LIMIT = 10
const START_WINDOW_MS = 10 * 60_000

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')

/** Сравнение хешей за постоянное время: длина у SHA-256 всегда одна. */
const sameHash = (left: string, right: string): boolean => {
  const a = Buffer.from(left, 'utf8')
  const b = Buffer.from(right, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Что известно о попытке входа к моменту, когда приложение спрашивает результат. */
export interface ClaimSubject {
  readonly claimSecretHash: string
  readonly telegramUserId: string | null
  readonly confirmedAt: Date | null
  readonly claimedAt: Date | null
  readonly expiresAt: Date
}

/**
 * Решение по одному опросу: отказать, ждать дальше или выдавать сессию.
 *
 * Вынесено отдельной чистой функцией намеренно. Здесь живёт вся защита этого
 * входа — секрет, срок, однократность, — и проверить её тестом важнее, чем
 * что-либо ещё в модуле. Функция без базы и без сети проверяется целиком.
 */
export const decideClaim = (
  subject: ClaimSubject | null,
  presentedSecret: string,
  now: Date,
): 'EXPIRED' | 'PENDING' | 'TAKE' => {
  if (subject === null || !sameHash(subject.claimSecretHash, hashToken(presentedSecret))) {
    return 'EXPIRED'
  }

  if (subject.claimedAt !== null || subject.expiresAt.getTime() <= now.getTime()) {
    return 'EXPIRED'
  }

  if (subject.confirmedAt === null || subject.telegramUserId === null) {
    return 'PENDING'
  }

  return 'TAKE'
}

/** Ответ бота на «Запустить»: текст и, если попытка привязана, данные кнопки входа. */
export interface TelegramLoginReply {
  readonly text: string
  readonly approveData: string | null
  readonly approveLabel: string
}

/** Ответ на «Это я»: текст и принята ли попытка — тогда бот предложит открыть карту. */
export interface TelegramApproveReply {
  readonly text: string
  readonly approved: boolean
}

const LOGIN_LABEL = 'Это я, войти'
const LINK_LABEL = 'Подключить мой Telegram'

const EXPIRED_TEXT =
  'Ссылка устарела. Вернитесь в приложение и нажмите «Войти через Telegram» ещё раз.'

@Injectable()
export class TelegramLoginService {
  private readonly logger = new Logger(TelegramLoginService.name)

  /**
   * Счётчик начатых входов по адресу. В памяти процесса намеренно: цена
   * промаха при перезапуске — десяток лишних строк в таблице, а вынесение
   * счётчика в Redis ради этого добавило бы зависимость и точку отказа
   * прямо на пути входа. Общий rate limit по ТЗ живёт перед API, на Cloudflare.
   */
  private readonly starts = new Map<string, number[]>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly bot: TelegramBotService,
    private readonly guestAuth: GuestAuthService,
    private readonly usernames: TelegramUsernameService,
  ) {}

  private unavailable(): BadRequestException {
    return new BadRequestException({
      error: {
        code: 'CHANNEL_UNAVAILABLE',
        message: 'Вход через Telegram не настроен',
      },
    })
  }

  private allow(ip: string): boolean {
    const now = Date.now()
    const fresh = (this.starts.get(ip) ?? []).filter((at) => now - at < START_WINDOW_MS)

    if (fresh.length >= START_LIMIT) {
      this.starts.set(ip, fresh)
      return false
    }

    fresh.push(now)
    this.starts.set(ip, fresh)

    // Карта не должна расти вечно: адреса, по которым давно не ходили,
    // выбрасываем попутно. Отдельного таймера ради этого заводить незачем.
    if (this.starts.size > 10_000) {
      for (const [key, times] of this.starts) {
        if (times.every((at) => now - at >= START_WINDOW_MS)) {
          this.starts.delete(key)
        }
      }
    }

    return true
  }

  /**
   * Начало входа: одноразовая ссылка на бота. С `linkGuestId` — не вход, а привязка
   * Telegram к карте этого гостя: бот спросит о другом, и забрать ответ входом нельзя.
   */
  async start(ip: string, linkGuestId: string | null = null): Promise<TelegramLoginStartResult> {
    if (!this.bot.enabled) {
      throw this.unavailable()
    }

    if (!this.allow(ip)) {
      throw new BadRequestException({
        error: {
          code: 'RATE_LIMITED',
          message: 'Слишком много попыток входа. Подождите десять минут.',
        },
      })
    }

    let username: string

    try {
      username = await this.bot.username()
    } catch (error) {
      this.logger.error(
        `Не удалось узнать имя бота: ${error instanceof Error ? error.message : 'неизвестно'}`,
      )
      throw this.unavailable()
    }

    // Истёкшие попытки чистим здесь же. Их единицы, и отдельное задание
    // по расписанию ради такой таблицы — деталь, которую придётся содержать.
    await this.prisma.telegramLoginRequest.deleteMany({
      where: { expiresAt: { lt: new Date(Date.now() - 60 * 60_000) } },
    })

    // 24 байта — 32 символа base64url. Telegram допускает в параметре ссылки
    // до 64 символов из [A-Za-z0-9_-], base64url укладывается ровно в них.
    const nonce = randomBytes(24).toString('base64url')
    const claimSecret = randomBytes(32).toString('base64url')

    const request = await this.prisma.telegramLoginRequest.create({
      data: {
        nonceHash: hashToken(nonce),
        claimSecretHash: hashToken(claimSecret),
        linkGuestId,
        expiresAt: new Date(Date.now() + LOGIN_TTL_SECONDS * 1_000),
      },
      select: { id: true },
    })

    return {
      requestId: request.id,
      claimSecret,
      url: `https://t.me/${username}?start=${nonce}`,
      expiresIn: LOGIN_TTL_SECONDS,
      pollAfter: POLL_AFTER_SECONDS,
    }
  }

  /**
   * «Запустить» по ссылке входа. Вызывается разбором сообщений, не контроллером.
   *
   * ВХОД НЕ ПОДТВЕРЖДАЕТСЯ ЗДЕСЬ. Раньше подтверждал сам «Запустить», и это
   * была дыра: злоумышленник начинал вход у себя, слал ссылку гостю («нажмите —
   * получите 100 баллов»), гость жал «Запустить» — и сессию его карты забирал
   * тот, у кого секрет попытки. Теперь «Запустить» только привязывает попытку
   * к этому Telegram, а вход подтверждает отдельная кнопка «Это я, войти»
   * под честным предупреждением. Нажать её может только тот же человек.
   *
   * Возвращает текст ответа и — если попытка привязана — данные кнопки.
   */
  async confirm(start: TelegramStart): Promise<TelegramLoginReply> {
    if (start.payload === null) {
      return {
        text:
          'Это ваша карта гостя: баллы и подарки в кафе, ресторанах и спа Пхукета.\n\n' +
          'Откройте её прямо здесь — входить отдельно не нужно.',
        approveData: null,
        approveLabel: LOGIN_LABEL,
      }
    }

    const now = new Date()

    // Одним запросом: попытка жива и не занята другим. Чужой «Запустить» по той же ссылке
    // её не перехватит. Тот же человек — можно: после перезапуска сервера Telegram отдаёт
    // последнее сообщение ещё раз, и ответ «ссылка устарела» был бы неправдой.
    const { count } = await this.prisma.telegramLoginRequest.updateMany({
      where: {
        nonceHash: hashToken(start.payload),
        OR: [{ telegramUserId: null }, { telegramUserId: start.userId }],
        confirmedAt: null,
        claimedAt: null,
        expiresAt: { gt: now },
      },
      data: {
        telegramUserId: start.userId,
        displayName: start.displayName,
        locale: start.locale,
      },
    })

    if (count === 0) {
      return { text: EXPIRED_TEXT, approveData: null, approveLabel: LOGIN_LABEL }
    }

    const approveData = `${LOGIN_APPROVE_PREFIX}${start.payload}`

    if (await this.isLink(start.payload)) {
      return {
        text:
          'Подключить этот Telegram к карте BonusOK, открытой в приложении.\n\n' +
          'После этого Telegram и приложение открывают одну карту, и баллы на ней общие.\n\n' +
          'Если «Подключить Telegram» только что нажали вы — подтвердите.\n\n' +
          'Если ссылку вам прислали — ничего не нажимайте: ваш Telegram привяжут к чужой карте, ' +
          'и ваши баллы достанутся её хозяину.',
        approveData,
        approveLabel: LINK_LABEL,
      }
    }

    return {
      text:
        'Вход в карту BonusOK на новом устройстве.\n\n' +
        'Если вход только что начали вы — нажмите «Это я, войти».\n\n' +
        'Если ссылку вам прислали или просят нажать за баллы — ничего не нажимайте: ' +
        'так пытаются войти в вашу карту и потратить ваши баллы.',
      approveData,
      approveLabel: LOGIN_LABEL,
    }
  }

  /**
   * «Это я, войти». Подтверждает попытку, только если нажал тот же Telegram,
   * что открыл ссылку, и попытка ещё жива.
   */
  async approve(approval: TelegramLoginApproval): Promise<TelegramApproveReply> {
    const { count } = await this.prisma.telegramLoginRequest.updateMany({
      where: {
        nonceHash: hashToken(approval.nonce),
        telegramUserId: approval.userId,
        confirmedAt: null,
        claimedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { confirmedAt: new Date() },
    })

    if (count === 0 && !(await this.alreadyApproved(approval))) {
      return { text: EXPIRED_TEXT, approved: false }
    }

    if (count > 0) {
      // Ни имени, ни идентификатора гостя в лог: это персональные данные
      // (железное правило 5). Факт события — можно.
      this.logger.log('Вход через Telegram подтверждён гостем')
    }

    return {
      text: (await this.isLink(approval.nonce))
        ? 'Готово, Telegram подключён. Та же карта откроется и здесь.'
        : 'Готово, вы вошли. Вернитесь туда, откуда пришли, — или откройте карту прямо здесь.',
      approved: true,
    }
  }

  /** То же нажатие пришло второй раз (перезапуск сервера, двойное касание) — вход уже есть. */
  private async alreadyApproved(approval: TelegramLoginApproval): Promise<boolean> {
    const same = await this.prisma.telegramLoginRequest.count({
      where: {
        nonceHash: hashToken(approval.nonce),
        telegramUserId: approval.userId,
        confirmedAt: { not: null },
        expiresAt: { gt: new Date() },
      },
    })

    return same > 0
  }

  private async isLink(nonce: string): Promise<boolean> {
    const request = await this.prisma.telegramLoginRequest.findUnique({
      where: { nonceHash: hashToken(nonce) },
      select: { linkGuestId: true },
    })

    return request !== null && request.linkGuestId !== null
  }

  /**
   * «Уже?» от приложения.
   *
   * Три причины отказа — нет такой попытки, не тот секрет, срок вышел —
   * отвечают одинаково. Различать их снаружи значит подсказывать,
   * существует ли попытка с таким идентификатором.
   */
  async claim(requestId: string, claimSecret: string): Promise<TelegramClaimResult> {
    const request = await this.find(requestId)

    // Попытку привязки входом не забрать: человек соглашался не на это.
    const verdict =
      request !== null && request.linkGuestId !== null
        ? 'EXPIRED'
        : decideClaim(request, claimSecret, new Date())

    if (verdict !== 'TAKE') {
      return { state: verdict, session: null }
    }

    if (request === null || request.telegramUserId === null) {
      // Недостижимо: «выдавать» получается только при заполненных полях.
      // Проверка нужна компилятору — и она же поймает расхождение, если
      // решение однажды изменят, а это место забудут.
      return { state: 'EXPIRED', session: null }
    }

    // Забрать сессию можно ровно один раз, и решает это база, а не проверка
    // выше: два одновременных опроса иначе создали бы две сессии.
    const taken = await this.prisma.telegramLoginRequest.updateMany({
      where: { id: requestId, claimedAt: null },
      data: { claimedAt: new Date() },
    })

    if (taken.count === 0) {
      return { state: 'EXPIRED', session: null }
    }

    const session = await this.guestAuth.loginWithTelegram(
      {
        externalId: request.telegramUserId,
        // Почты Telegram не даёт: к карте из Google он привязывается вручную.
        email: null,
        displayName: request.displayName,
      },
      request.locale ?? 'ru',
    )
    // Вход Telegram не ждёт: ник нужен владельцу потом, а не гостю сейчас.
    void this.usernames.refresh(request.telegramUserId)

    return { state: 'READY', session }
  }

  /**
   * Подтверждение привязки. «Один раз» здесь не нужно: попытка с самого начала принадлежит
   * одному гостю и одному Telegram, а повтор ничего не меняет. Зато потерянный по дороге
   * ответ не превращается в «ссылка устарела» при уже подключённом Telegram.
   */
  async claimForLink(
    guestId: string,
    requestId: string,
    claimSecret: string,
    merge?: CardMergeMode,
  ): Promise<GuestLinkLoginResult> {
    const request = await this.find(requestId)
    const verdict =
      request?.linkGuestId === guestId
        ? decideClaim({ ...request, claimedAt: null }, claimSecret, new Date())
        : 'EXPIRED'

    if (verdict !== 'TAKE') {
      return { state: verdict }
    }

    if (request?.telegramUserId == null) {
      return { state: 'EXPIRED' }
    }

    // Подтверждение в боте и вход в приложение — одна сессия одного человека: этого
    // достаточно, чтобы предложить слить его вторую карту (docs/02, раздел 1.3.3).
    const offer = await this.guestAuth.linkIdentity(
      guestId,
      'TELEGRAM',
      { externalId: request.telegramUserId, email: null, displayName: request.displayName },
      merge,
    )
    void this.usernames.refresh(request.telegramUserId)

    return offer === null ? { state: 'READY' } : { state: 'PENDING', merge: offer }
  }

  private async find(requestId: string) {
    if (!this.bot.enabled) {
      throw this.unavailable()
    }

    return this.prisma.telegramLoginRequest.findUnique({
      where: { id: requestId },
      select: {
        claimSecretHash: true,
        telegramUserId: true,
        linkGuestId: true,
        displayName: true,
        locale: true,
        confirmedAt: true,
        claimedAt: true,
        expiresAt: true,
      },
    })
  }

  /**
   * Вход из мини-приложения: Telegram сам открыл нашу страницу и вложил в неё
   * подписанные данные о том, кто это. Проверяем подпись — и выдаём сессию.
   *
   * ПОЧЕМУ ЗДЕСЬ, А НЕ ОТДЕЛЬНЫМ СЕРВИСОМ. Дальше начала работа, которая уже
   * написана: найти способ входа, склеить карты, завести гостя, выдать токены.
   * Отличается ровно одно — чем подтверждена личность.
   *
   * ЯЗЫК БЕРЁМ ИЗ TELEGRAM. Человек, у которого мессенджер на тайском, скорее
   * прочитает карту на тайском; у нас пока русский и английский, остальные
   * языки сводятся к английскому на стороне словаря.
   */
  async loginFromMiniApp(initData: string): Promise<GuestAuthResult> {
    let user: TelegramMiniAppUser
    let former: boolean

    try {
      ;({ user, former } = verifySharedInitData(initData))
    } catch (error) {
      // Наружу — один общий отказ: по тому, ЧЕМ именно плоха строка, подбирать
      // её было бы удобнее. Причина уходит в лог.
      this.logger.warn(
        `Мини-приложение: подпись не принята — ${error instanceof Error ? error.message : 'неизвестно'}`,
      )

      throw new UnauthorizedException({
        error: { code: 'TELEGRAM_INIT_DATA_REJECTED', message: 'Telegram не подтвердил вход' },
      })
    }

    const result = await this.guestAuth.loginWithTelegram(
      {
        externalId: user.id,
        // Почты Telegram не даёт: к карте из Google он привязывается вручную.
        email: null,
        displayName: user.displayName,
      },
      user.languageCode ?? 'ru',
    )
    await this.usernames.remember(user.id, user.username)

    // Из чата бота (кнопка приветствия, «Моя карта») чат уже есть — второе приветствие ни к чему.
    if (result.isNew && user.allowsWriteToPm && user.openedByLink) {
      // Вход не ждёт Telegram: приветствие — вежливость, а не условие входа.
      void this.greet(user, former)
    }

    return result
  }

  /** Карта открыта в прежнем боте — имя нового, чтобы позвать туда. Иначе null. */
  async movedTo(initData: string): Promise<string | null> {
    try {
      return verifySharedInitData(initData).former ? await this.bot.usernameOrNull() : null
    } catch {
      // Подпись не сошлась — это скажет сам вход; звать некуда.
      return null
    }
  }

  /**
   * Первое сообщение бота новому гостю, открывшему карту мимо чата: старый QR друга
   * (`t.me/<бот>?startapp=…`), ссылка таблички. Владелец 23.12.2026: «бот не запускается, и
   * поэтому второй раз найти бота в тг нет возможности». Чат появляется у человека, как только
   * бот ему написал, — дальше карта в один шаг из списка чатов.
   *
   * ОДИН РАЗ: только при заведении гостя (`isNew`) — второго «нового» входа того же аккаунта
   * Telegram не бывает. И только если человек разрешил боту писать (`allows_write_to_pm`):
   * иначе Telegram сообщение не доставит.
   */
  private async greet(
    { id: telegramUserId, languageCode }: TelegramMiniAppUser,
    former: boolean,
  ): Promise<void> {
    const url = getEnv().guestAppUrl

    try {
      // Пришёл по старому QR прежнего бота: написать ему может только он — и сразу зовёт в нового.
      if (former) {
        const { text, button } = movedMessage(await this.bot.username(), toLocale(languageCode))
        await this.bot.former?.sendMessageWithLink(telegramUserId, text, button)
        return
      }
      if (url === '') {
        await this.bot.api.sendMessage(telegramUserId, NEW_GUEST_WELCOME)
      } else {
        await this.bot.api.sendMessageWithCard(telegramUserId, NEW_GUEST_WELCOME, {
          text: 'Открыть карту',
          url,
        })
      }
    } catch (error) {
      this.logger.warn(
        `Приветствие новому гостю в Telegram не ушло: ${error instanceof Error ? error.message : 'неизвестно'}`,
      )
    }
  }
}
