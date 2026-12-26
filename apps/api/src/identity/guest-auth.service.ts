import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto'

import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common'
import type {
  CardMergeMode,
  CardMergeOffer,
  GuestAuthResult,
  OtpChannel,
  OtpRequestResult,
} from '@positive/contracts'
import jwt from 'jsonwebtoken'

import { hashPin, verifyPin } from '../auth/pin'
import { getEnv } from '../common/config/env'
import { ROTATED, SUPERSEDED, undeliveredLink } from '../common/session/replay'
import { signGuestToken } from '../common/tenant/access-token'
import { maskPhone } from '../common/pii/mask-phone'
import { PrismaService } from '../core/prisma.service'
import type { Prisma } from '../generated/prisma/client'
import { CardMergeService } from './card-merge.service'
import { verifyGoogleIdToken, type GoogleAccount } from './google-token'

/**
 * Вход гостя по коду подтверждения. docs/02, разделы 1.1–1.2.
 *
 * КАНАЛ ДОСТАВКИ — DEV, ПОКА НЕТ SMS-ПРОВАЙДЕРА. Решение владельца «пока без
 * SMS»: код пишется в лог сервера, а вне production дополнительно возвращается
 * в ответе (поле devCode) — иначе гостевой контур нельзя ни разрабатывать,
 * ни показывать. Появится провайдер — добавится канал, форма ответа не
 * изменится: devCode в production не отдаётся УЖЕ СЕЙЧАС, и это проверяет тест.
 *
 * Хеширование кода — тем же scrypt, что PIN сотрудника: шесть цифр, та же
 * честная оценка стойкости, тот же вывод — защищают лимит попыток и срок
 * жизни, а хеш лишь не даёт прочитать коды из украденной базы.
 */

/** docs/02, раздел 1.1: код живёт 5 минут, повтор не раньше чем через 60 секунд. */
const OTP_TTL_SECONDS = 300
const OTP_RESEND_SECONDS = 60
/** docs/02, раздел 1.2: пять неверных попыток — блокировка requestId. */
const OTP_MAX_ATTEMPTS = 5
/** docs/02, раздел 1.1: три запроса на номер за десять минут. */
const OTP_PHONE_LIMIT = 3
const OTP_PHONE_WINDOW_MS = 10 * 60_000

/** docs/05, раздел 2: access гостя 15 минут, refresh 30 дней с ротацией. */
const GUEST_ACCESS_TTL_SECONDS = 15 * 60
const GUEST_REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')

/**
 * Аккаунт у поставщика входа, приведённый к общему виду.
 *
 * Отличаются поставщики ровно почтой: Google отдаёт подтверждённую, LINE —
 * иногда, Telegram — никогда. Поэтому поле есть, но допускает пустоту,
 * и от неё зависит единственное — можно ли склеить карты автоматически.
 */
export interface SocialAccount {
  readonly externalId: string
  readonly email: string | null
  readonly displayName: string | null
}

interface GuestRefreshClaims {
  readonly guestId: string
  readonly sessionId: string
  readonly familyId: string
}

@Injectable()
export class GuestAuthService {
  private readonly logger = new Logger(GuestAuthService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly cardMerge: CardMergeService,
  ) {}

  private get secret(): string {
    const secret = getEnv().accessTokenSecret
    if (secret.length === 0) {
      throw new Error('ACCESS_TOKEN_SECRET не задан: нечем подписывать гостевые токены')
    }
    return secret
  }

  private rejected(reason: string, details: Record<string, unknown> = {}): UnauthorizedException {
    this.logger.warn(`Гостевой вход отклонён: ${reason} ${JSON.stringify(details)}`)
    return new UnauthorizedException({
      error: { code: 'UNAUTHORIZED', message: 'Не удалось войти' },
    })
  }

  async requestOtp(phone: string, channel: OtpChannel): Promise<OtpRequestResult> {
    if (channel !== 'DEV') {
      // Честный отказ вместо тихой подмены канала: касса и приложение должны
      // знать, что SMS ещё нет, а не думать, что код «где-то потерялся».
      throw new BadRequestException({
        error: {
          code: 'CHANNEL_UNAVAILABLE',
          message: 'Пока доступен только DEV-канал: SMS-провайдер не подключён',
        },
      })
    }

    const since = new Date(Date.now() - OTP_PHONE_WINDOW_MS)
    const recent = await this.prisma.otpRequest.count({
      where: { phoneE164: phone, createdAt: { gt: since } },
    })

    if (recent >= OTP_PHONE_LIMIT) {
      // 429 по контракту docs/02, раздел 1.1.
      throw new BadRequestException({
        error: {
          code: 'RATE_LIMITED',
          message: 'Слишком много запросов кода. Подождите десять минут.',
        },
      })
    }

    // randomInt криптостойкий; ведущие нули сохраняются форматированием.
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0')

    const request = await this.prisma.otpRequest.create({
      data: {
        phoneE164: phone,
        codeHash: await hashPin(code),
        channel,
        expiresAt: new Date(Date.now() + OTP_TTL_SECONDS * 1_000),
      },
      select: { id: true },
    })

    const production = getEnv().nodeEnv === 'production'

    // Телефон в лог — только маской (железное правило 5). Код — только вне
    // production: это и есть DEV-канал доставки.
    this.logger.log(
      `Код подтверждения для ${maskPhone(phone)}: ${production ? '[скрыт]' : code} ` +
        `(requestId ${request.id})`,
    )

    return {
      requestId: request.id,
      expiresIn: OTP_TTL_SECONDS,
      resendAfter: OTP_RESEND_SECONDS,
      ...(production ? {} : { devCode: code }),
    }
  }

  async verifyOtp(requestId: string, code: string, locale?: string): Promise<GuestAuthResult> {
    const request = await this.prisma.otpRequest.findFirst({ where: { id: requestId } })

    if (request === null) {
      throw this.rejected('запрос кода не найден', { requestId })
    }
    if (request.verifiedAt !== null) {
      throw this.rejected('код уже использован', { requestId })
    }
    if (request.expiresAt <= new Date()) {
      throw this.rejected('код просрочен', { requestId })
    }
    if (request.attempts >= OTP_MAX_ATTEMPTS) {
      throw this.rejected('запрос заблокирован после серии неудач', { requestId })
    }

    const ok = await verifyPin(code, request.codeHash)

    if (!ok) {
      // Счётчик — отдельным запросом ДО отказа, а не в транзакции с ним:
      // урок входа по PIN — штраф, записанный в отменяемой транзакции,
      // не наступает никогда.
      await this.prisma.otpRequest.update({
        where: { id: request.id },
        data: { attempts: { increment: 1 } },
      })
      throw this.rejected('неверный код', { requestId, attempts: request.attempts + 1 })
    }

    await this.prisma.otpRequest.update({
      where: { id: request.id },
      data: { verifiedAt: new Date() },
    })

    // ГОСТЬ ПО ТЕЛЕФОНУ — ЧЕРЕЗ ФУНКЦИЮ С ПОВЫШЕННЫМИ ПРАВАМИ.
    //
    // Обычный запрос здесь возвращал пусто ВСЕГДА, даже для существующего
    // гостя: политика пускает к строке по условию `id = app.guest_id`,
    // а при входе объявлять нечего — идентификатор как раз и разыскивается.
    // Замкнутый круг; разрывается так же, как для устройств кассы.
    //
    // Функция отдаёт ровно один идентификатор и вызывается только ПОСЛЕ
    // проверки кода, то есть тем, кто уже доказал владение номером.
    const found = await this.prisma.$queryRaw<Array<{ guestId: string | null }>>`
      SELECT guest_id_for_phone(${request.phoneE164}) AS "guestId"
    `

    const existingId = found[0]?.guestId ?? null

    // Идентификатор нового гостя придумывается ДО вставки: политика сверяет
    // строку с app.guest_id, а он был бы известен только после вставки —
    // которую сама же политика и не пропустит на чтении. Prisma после INSERT
    // всегда читает созданную строку.
    //
    // Телефон остаётся уникальным: гонка двух подтверждений упрётся в базу,
    // а не заведёт двух людей с одним номером.
    const guestId = existingId ?? randomUUID()

    const guest = await this.prisma.forGuest(guestId, async (tx) =>
      existingId === null
        ? tx.guest.create({
            data: {
              id: guestId,
              phoneE164: request.phoneE164,
              ...(locale === undefined ? {} : { locale }),
            },
          })
        : tx.guest.update({ where: { id: guestId }, data: { lastSeenAt: new Date() } }),
    )

    return this.issueTokens(guest, existingId === null, randomUUID(), null)
  }

  /**
   * Вход через Google.
   *
   * Кода подтверждения здесь нет и не нужно: личность уже подтвердил Google,
   * и его токен мы проверяем сами — подпись, выпускающего, срок и то, что
   * токен выписан именно нашему приложению (`google-token.ts`).
   *
   * ТЕЛЕФОН НЕ СПРАШИВАЕТСЯ. Google его не отдаёт, а требовать отдельно значит
   * вернуть трение, ради устранения которого вход и добавлялся. Цена названа
   * в docs/01: кассир находит такого гостя только по QR-коду.
   *
   * СКЛЕЙКА КАРТ. Один человек может войти сегодня через Google, завтра через
   * LINE — и получить две карты с разными балансами. Поэтому при первом входе
   * ищется гость с ТОЙ ЖЕ подтверждённой почтой, и новый способ входа
   * привязывается к нему, а не заводит второго человека.
   *
   * Почта берётся только подтверждённая (это обеспечивает `verifyGoogleIdToken`):
   * иначе достаточно назваться чужим адресом, чтобы забрать чужие баллы.
   */
  async loginWithGoogle(idToken: string): Promise<GuestAuthResult> {
    return this.signInWithIdentity('GOOGLE', await this.googleAccount(idToken), 'en')
  }

  /** Привязать Google к карте вошедшего гостя. Предложение слить карты — на `merge: 'ask'`. */
  async linkGoogle(
    guestId: string,
    idToken: string,
    merge?: CardMergeMode,
  ): Promise<CardMergeOffer | null> {
    return this.linkIdentity(guestId, 'GOOGLE', await this.googleAccount(idToken), merge)
  }

  private async googleAccount(idToken: string): Promise<GoogleAccount> {
    try {
      return await verifyGoogleIdToken(idToken, getEnv().googleClientId)
    } catch (error) {
      // Наружу — один общий отказ. По тому, ЧЕМ именно плох токен, подбирать
      // его было бы удобнее; в лог причина попадает, гостю — нет.
      throw this.rejected('токен Google не принят', {
        reason: error instanceof Error ? error.message : 'неизвестно',
      })
    }
  }

  /**
   * Второй способ входа — к той же карте, а не к новой. docs/02, раздел 1.3.2.
   *
   * ЗАЧЕМ. Карту открывают и приложением, и мини-приложением Telegram (владелец
   * 16.12.2026: «делаем и так, и так»). В приложение гость вошёл через Google, в Telegram
   * его узнаёт сам Telegram — почты там нет, и без привязки это два гостя с разными
   * баллами. Здесь человек сам, уже войдя, подтверждает второй аккаунт.
   *
   * АККАУНТ УЖЕ ПРИНАДЛЕЖИТ ДРУГОЙ КАРТЕ:
   * - карта пустая (ни одного заведения) — она появилась от случайного открытия, вход
   *   переезжает сюда, её сессии гасим: иначе в Telegram так и висела бы пустая карта;
   * - на карте есть заведения — отказ. Сложить баллы двух карт — решение владельца, а не
   *   побочный эффект кнопки: приветственные и приглашения посчитались бы дважды.
   */
  async linkIdentity(
    guestId: string,
    provider: 'GOOGLE' | 'TELEGRAM',
    account: SocialAccount,
    merge?: CardMergeMode,
  ): Promise<CardMergeOffer | null> {
    const known = await this.prisma.guestIdentity.findFirst({
      where: { provider, externalId: account.externalId },
      select: { id: true, guestId: true },
    })

    if (known?.guestId === guestId) {
      return null
    }

    try {
      await this.moveIdentity(guestId, provider, account, known)
      return null
    } catch (error) {
      // Две карты с баллами — слияние, если гость о нём спросил (`merge`). Сборки до
      // 22.12.2026 не спрашивают и получают прежний отказ. docs/02, раздел 1.3.3.
      if (merge === undefined || known === null || !hasCode(error, 'LOGIN_HAS_OWN_CARD')) {
        throw error
      }

      const request = {
        survivorId: guestId,
        absorbedId: known.guestId,
        identityId: known.id,
        provider,
      }
      if (merge === 'ask') {
        const offer = await this.cardMerge.offer(request)
        return offer === 'MERGED' ? null : offer
      }
      await this.cardMerge.confirm(request)
      return null
    }
  }

  private async moveIdentity(
    guestId: string,
    provider: 'GOOGLE' | 'TELEGRAM',
    account: SocialAccount,
    known: { id: string; guestId: string } | null,
  ): Promise<void> {
    // Контур — владельца аккаунта: его участия и заказы и считаем.
    await this.prisma.forGuest(known?.guestId ?? guestId, async (tx) => {
      // Две привязки к одной карте разом — по очереди: иначе обе увидят «свободно».
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`guest-link:${guestId}`}, 0))`

      // Два Telegram у одного гостя — вопрос «куда слать новости», на который ответа нет.
      const another = await tx.guestIdentity.findFirst({
        where: { provider, guestId, externalId: { not: account.externalId } },
        select: { id: true },
      })
      if (another !== null) {
        throw this.conflict('LOGIN_ALREADY_LINKED', 'К этой карте уже привязан другой аккаунт')
      }

      const data = { guestId, email: account.email, lastSeenAt: new Date() }

      if (known === null) {
        await tx.guestIdentity.create({
          data: { ...data, provider, externalId: account.externalId },
        })
        return
      }

      // Строку гостя держим до конца: вступление в заведение ссылается на неё и подождёт,
      // поэтому «пустая» карта не получит баллы между подсчётом и переносом входа.
      await tx.$queryRaw`SELECT id FROM "Guest" WHERE id = ${known.guestId} FOR UPDATE`

      if (!(await this.isEmptyCard(tx, known.guestId))) {
        throw (await this.prisma.forGuest(guestId, (own) => this.isEmptyCard(own, guestId)))
          ? this.conflict(
              'CURRENT_CARD_EMPTY',
              'Карта с баллами — у того аккаунта, а эта пустая. Выйдите и войдите им',
            )
          : this.conflict(
              'LOGIN_HAS_OWN_CARD',
              'У этого аккаунта уже есть своя карта с баллами — две карты сложить пока нельзя',
            )
      }

      // Условие на прежнего гостя: вход могли привязать в другом окне.
      const moved = await tx.guestIdentity.updateMany({
        where: { id: known.id, guestId: known.guestId },
        data,
      })
      if (moved.count === 0) {
        throw this.conflict(
          'LOGIN_ALREADY_LINKED',
          'Этот аккаунт только что привязали к другой карте',
        )
      }
      await tx.guestSession.updateMany({
        where: { guestId: known.guestId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'LOGIN_MOVED' },
      })
    })
  }

  /** Ни заведений, ни заказов: терять на такой карте нечего. */
  private async isEmptyCard(tx: Prisma.TransactionClient, guestId: string): Promise<boolean> {
    const venues = await tx.membership.count({ where: { guestId } })
    const orders = await tx.guestOrder.count({ where: { guestId } })

    return venues + orders === 0
  }

  private conflict(code: string, message: string): ConflictException {
    return new ConflictException({ error: { code, message } })
  }

  /**
   * Вход через Telegram — вторая половина обмена, описанного в контракте
   * `TelegramLoginStartResult`. Личность к этому моменту уже подтверждена:
   * сообщение пришло от самого Telegram, а не от того, кто спрашивает.
   *
   * ПОЧТЫ У TELEGRAM НЕТ, и это не мелочь: склеить карту с уже существующей
   * не по чему. Человек, вошедший вчера через Google, а сегодня через Telegram,
   * получит две карты — если не привяжет Telegram к своей карте сам, кнопкой в
   * профиле (`linkIdentity`). Делать это догадкой по имени нельзя: совпадение имён
   * встречается чаще, чем кажется, а ценой ошибки будет чужой баланс.
   */
  async loginWithTelegram(account: SocialAccount, locale: string): Promise<GuestAuthResult> {
    return this.signInWithIdentity('TELEGRAM', account, locale)
  }

  /**
   * Общая половина всех входов «через аккаунт»: поставщик уже подтвердил
   * личность, дальше работа одна и та же независимо от того, кто это был.
   *
   * Вынесено сюда сознательно. Google и Telegram отличаются ровно двумя
   * вещами — как проверяется подтверждение и есть ли почта; всё остальное
   * (найти способ входа, склеить карты, завести гостя, выдать токены)
   * совпадает до строчки. Две копии этого кода разъехались бы на первой же
   * правке, причём разъехались бы молча.
   */
  private async signInWithIdentity(
    provider: 'GOOGLE' | 'LINE' | 'TELEGRAM',
    account: SocialAccount,
    locale: string,
  ): Promise<GuestAuthResult> {
    // Таблица способов входа адресуется самим аккаунтом и политикой не закрыта:
    // в этот момент гость ещё не объявлен, объявлять нечего.
    const known = await this.prisma.guestIdentity.findFirst({
      where: { provider, externalId: account.externalId },
      select: { id: true, guestId: true },
    })

    if (known !== null) {
      const guest = await this.prisma.forGuest(known.guestId, async (tx) => {
        await tx.guestIdentity.update({
          where: { id: known.id },
          data: { lastSeenAt: new Date(), email: account.email },
        })

        return tx.guest.update({
          where: { id: known.guestId },
          data: { lastSeenAt: new Date() },
        })
      })

      return this.issueTokens(guest, false, randomUUID(), null)
    }

    // Первый вход этим аккаунтом. Возможно, человек нам уже знаком по другому.
    const sameEmail =
      account.email === null
        ? null
        : await this.prisma.guestIdentity.findFirst({
            where: { email: account.email },
            select: { guestId: true },
          })

    // Идентификатор нового гостя придумываем САМИ, до вставки. Иначе объявить
    // гостя политике нечем: она сверяет строку с app.guest_id, а он был бы
    // известен только после вставки — которую сама же политика и не пропустит
    // на чтении. Prisma после INSERT всегда читает созданную строку.
    const guestId = sameEmail?.guestId ?? randomUUID()

    const guest = await this.prisma.forGuest(guestId, async (tx) => {
      const record =
        sameEmail === null
          ? await tx.guest.create({
              data: {
                id: guestId,
                // Телефона нет и не будет спрошен — см. пояснение выше.
                displayName: account.displayName,
                locale,
              },
            })
          : await tx.guest.update({ where: { id: guestId }, data: { lastSeenAt: new Date() } })

      await tx.guestIdentity.create({
        data: {
          guestId,
          provider,
          externalId: account.externalId,
          email: account.email,
          lastSeenAt: new Date(),
        },
      })

      return record
    })

    // «Новый» — именно новый человек, а не новый способ входа: гость, к карте
    // которого мы только что привязали второй аккаунт, новым не является,
    // и показывать ему приветствие новичка было бы неверно.
    return this.issueTokens(guest, sameEmail === null, randomUUID(), null)
  }

  /** Ротация refresh гостя. Механика та же, что у сотрудников: повтор гасит цепочку. */
  async refresh(refreshToken: string): Promise<GuestAuthResult> {
    const claims = this.readRefresh(refreshToken)
    if (claims === null) {
      throw this.rejected('refresh не прошёл проверку')
    }

    const refreshTokenHash = hashToken(refreshToken)
    const found = await this.prisma.guestSession.findFirst({
      where: { refreshTokenHash },
      select: { guestId: true },
    })

    if (found === null) {
      throw this.rejected('сессия не найдена', { sessionId: claims.sessionId })
    }

    // В КОНТУРЕ ГОСТЯ: без него под ролью приложения (positive_app, как в бою) его строка не
    // видна вовсе, и каждая перезагрузка карты выкидывала на вход (круг 1, Б1; страж —
    // guest-refresh-app-role). Идентификатор — из сессии по хэшу refresh, а не из клеймов.
    const { guestId } = found
    const attempt = await this.prisma.forGuest(guestId, async (tx) => {
      await lockGuest(tx, guestId)
      const session = await tx.guestSession.findUniqueOrThrow({ where: { refreshTokenHash } })
      const chain = { guestId, familyId: session.familyId }
      const undelivered =
        session.revokedAt === null
          ? null
          : await undeliveredLink(tx.guestSession, chain, session, new Date())

      if (session.revokedAt !== null && undelivered === null) {
        // Гасить здесь нельзя: отказ откатил бы отзыв вместе с транзакцией.
        return { outcome: 'REUSE_DETECTED' as const, chain }
      }

      if (session.expiresAt <= new Date()) {
        throw this.rejected('срок сессии истёк', { sessionId: session.id })
      }

      const guest = await tx.guest.findFirst({ where: { id: guestId } })
      if (guest === null) {
        throw this.rejected('гость сессии не найден', { sessionId: session.id })
      }

      const now = new Date()
      await tx.guestSession.update({
        where: { id: undelivered?.id ?? session.id },
        data: {
          usedAt: undelivered === null ? now : null,
          revokedAt: now,
          revokedReason: undelivered === null ? ROTATED : SUPERSEDED,
        },
      })

      const tokens = await this.issueTokens(
        guest,
        false,
        session.familyId,
        undelivered?.id ?? session.id,
        tx,
      )
      return { outcome: 'OK' as const, tokens }
    })

    if (attempt.outcome === 'REUSE_DETECTED') {
      const { familyId } = attempt.chain
      const revoked = await this.prisma.forGuest(guestId, async (tx) => {
        // В очередь с обновлениями: звено, выданное в этот же миг, иначе уцелело бы.
        await lockGuest(tx, guestId)
        return tx.guestSession.updateMany({
          where: { ...attempt.chain, revokedAt: null },
          data: { revokedAt: new Date(), revokedReason: 'TOKEN_REUSED' },
        })
      })
      if (revoked.count > 0) {
        this.logger.error(
          `Повтор отозванного гостевого refresh: цепочка ${familyId} погашена, ` +
            `звеньев ${revoked.count}.`,
        )
      }
      throw this.rejected('повтор отозванного refresh', { familyId })
    }

    return attempt.tokens
  }

  /** Выход гостя: вся цепочка. Негодный токен — тоже успех, выйти нельзя «не суметь». */
  async logout(refreshToken: string): Promise<void> {
    const claims = this.readRefresh(refreshToken)
    if (claims === null) {
      return
    }

    const { guestId, familyId } = claims
    await this.prisma.forGuest(guestId, async (tx) => {
      await lockGuest(tx, guestId)
      await tx.guestSession.updateMany({
        where: { guestId, familyId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'LOGOUT' },
      })
    })
  }

  private readRefresh(refreshToken: string): GuestRefreshClaims | null {
    try {
      const raw = jwt.verify(refreshToken, this.secret, { algorithms: ['HS256'] }) as Record<
        string,
        unknown
      >
      const { kind, guestId, sessionId, familyId } = raw
      return kind === 'guest-refresh' &&
        typeof guestId === 'string' &&
        typeof sessionId === 'string' &&
        typeof familyId === 'string'
        ? { guestId, sessionId, familyId }
        : null
    } catch {
      return null
    }
  }

  private async issueTokens(
    guest: { id: string; displayName: string | null; mode: string; locale: string },
    isNew: boolean,
    familyId: string,
    parentId: string | null,
    db: Pick<Prisma.TransactionClient, 'guestSession'> = this.prisma,
  ): Promise<GuestAuthResult> {
    const sessionId = randomUUID()
    const nonce = randomBytes(32).toString('base64url')

    const refreshToken = jwt.sign(
      { kind: 'guest-refresh', guestId: guest.id, sessionId, familyId, nonce },
      this.secret,
      { algorithm: 'HS256', expiresIn: GUEST_REFRESH_TTL_SECONDS },
    )

    await db.guestSession.create({
      data: {
        id: sessionId,
        guestId: guest.id,
        familyId,
        parentId,
        refreshTokenHash: hashToken(refreshToken),
        expiresAt: new Date(Date.now() + GUEST_REFRESH_TTL_SECONDS * 1_000),
      },
    })

    return {
      accessToken: signGuestToken({ guestId: guest.id }, this.secret, GUEST_ACCESS_TTL_SECONDS),
      refreshToken,
      expiresIn: GUEST_ACCESS_TTL_SECONDS,
      guest: {
        id: guest.id,
        displayName: guest.displayName,
        mode: guest.mode as 'TOURIST' | 'RESIDENT',
        locale: guest.locale,
      },
      isNew,
    }
  }
}

/** Обновления одного гостя — по очереди. */
const lockGuest = async (tx: Prisma.TransactionClient, guestId: string): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM "Guest" WHERE id = ${guestId}::text FOR NO KEY UPDATE`
}

/** Отказ с этим кодом из `conflict()`. */
const hasCode = (error: unknown, code: string): boolean => {
  if (!(error instanceof ConflictException)) {
    return false
  }
  const body = error.getResponse() as { error?: { code?: unknown } }
  return body.error?.code === code
}
