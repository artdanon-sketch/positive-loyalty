import { createHash, randomBytes, randomUUID } from 'node:crypto'

import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common'
import type {
  AccountState,
  AuthTokens,
  ChangePasswordInput,
  OwnerCodeClaimed,
  OwnerCodeCreated,
  OwnerCodeRedeemed,
  OwnerCodeState,
  OwnerNetworkAccess,
  OwnerVenue,
  Role,
  TabletLoginInput,
} from '@positive/contracts'
import jwt from 'jsonwebtoken'

import { getEnv } from '../common/config/env'
import { ROTATED, SUPERSEDED, undeliveredLink } from '../common/session/replay'
import { signAccessToken } from '../common/tenant/access-token'
import { liveOwnerAccess, ownerAccessUntil } from '../common/tenant/owner-access'
import { liveTablet, tabletDeviceId, tabletOfDevice } from '../common/tenant/tablet-access'
import type { Prisma } from '../generated/prisma/client'
import { AuditService, type AuditActorType } from '../core/audit.service'
import { TenantContext } from '../common/tenant/tenant-context'
import { ownerNetworkRequired, ownerNetworkVenues, type OwnerSession } from '../core/owner-network'
import { PrismaService } from '../core/prisma.service'
import { isUniqueViolation } from '../core/random-code'

import { deviceLabel } from './device-label'
import { OwnerCodeService, type OwnerCodeOwner } from './owner-code.service'
import { hashPin, verifyPin } from './pin'
import { TabletsService } from './tablets.service'
import {
  PosTicketError,
  peekMerchant,
  posTicketKey,
  signPosLinkToken,
  verifyPosLinkToken,
  verifyPosTicket,
  type PosTicketClaims,
} from './pos-ticket'

/**
 * Вход сотрудников и обновление сессий.
 * docs/02, разделы 1.3–1.4 · docs/05, раздел 2.
 *
 * ЕДИНЫЙ ОТВЕТ НА ВСЕ ОТКАЗЫ. Наружу всегда один и тот же 401 без подробностей:
 * не важно, устройство не зарегистрировано, сотрудник уволен, PIN неверный или
 * учётка заблокирована. Любое различие превращает эндпоинт в оракул — по нему
 * перебирают устройства и узнают, какие PIN «почти подошли».
 * Подробности уходят в лог, где их видит владелец, а не атакующий.
 */

/** Кассиру и менеджеру — 8 часов (docs/05, раздел 2): смена длинная, перелогин у кассы недопустим. */
const STAFF_ACCESS_TTL_SECONDS = 8 * 60 * 60
/** Refresh — 30 дней с ротацией на каждом использовании. */
const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60

/** Порог блокировки PIN. Десять тысяч вариантов у четырёх цифр — перебор должен упираться быстро. */
const PIN_MAX_ATTEMPTS = 5
const PIN_LOCK_MINUTES = 15

interface RefreshClaims {
  readonly tenantId: string
  readonly sessionId: string
  readonly familyId: string
}

/** Refresh высокоэнтропийный и случайный — быстрый хеш здесь уместен, KDF не нужен. */
const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')

/**
 * Код устройства — половина ключа кассира (вторая — PIN), поэтому в лог идёт
 * только его хвост: по нему поддержка узнает своё устройство, а перебирать
 * PIN по чужому коду из логов не получится.
 */
const maskDevice = (deviceId: string): string =>
  deviceId.length <= 4 ? '…' : `…${deviceId.slice(-4)}`

/** Роль сотрудника — субъект аудита; у админа платформы своего субъекта в AuditActorType нет. */
const actorTypeOf = (role: string): AuditActorType =>
  role === 'OWNER' || role === 'MANAGER' || role === 'CASHIER' ? role : 'SYSTEM'

/**
 * Пропуск на привязку не годится: истёк, подделан или уже использован. Отдельный
 * код, а не безликий 401 пароля: иначе человек вводит верный пароль в мёртвую
 * форму. Оракула нет — пропуск выписали мы, о пароле ответ ничего не говорит.
 */
const linkExpired = (): UnauthorizedException =>
  new UnauthorizedException({
    error: {
      code: 'POS_LINK_EXPIRED',
      message:
        'Ссылка для привязки устарела. Нажмите «Бэк-офис лояльности» в POSik ещё раз — пароль понадобится один раз.',
    },
  })

/** Строка сотрудника, которой открывают сессию. */
interface SignInRow {
  readonly id: string
  readonly displayName: string
  readonly role: Role
}

/** Чем открыта сессия: билетом (`sessionId` = jti) и каким владельцем сети. */
interface SessionOrigin {
  readonly sessionId?: string
  readonly posOwnerId?: string | null
}

/** Откуда пришёл обмен билета — в аудит. */
export interface RequestMeta {
  readonly ip: string | null
  readonly userAgent: string | null
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name)
  /** Ленивый холостой хеш для выравнивания времени отказа. */
  private dummyHash: Promise<string> | null = null

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tablets: TabletsService,
    private readonly ownerCodes: OwnerCodeService,
  ) {}

  private get secret(): string {
    const secret = getEnv().accessTokenSecret
    if (secret.length === 0) {
      throw new Error('ACCESS_TOKEN_SECRET не задан: нечем подписывать и проверять токены')
    }
    return secret
  }

  private rejected(reason: string, details: Record<string, unknown> = {}): UnauthorizedException {
    // PII в лог не уходит: только идентификаторы и причина.
    this.logger.warn(`Вход отклонён: ${reason} ${JSON.stringify(details)}`)
    return new UnauthorizedException({
      error: { code: 'UNAUTHORIZED', message: 'Не удалось войти' },
    })
  }

  /**
   * Вход по PIN с зарегистрированного устройства.
   *
   * Заведение определяется устройством, а не телом запроса: `deviceId` глобально
   * уникален, и функция `auth_tenant_for_device` — единственный способ узнать
   * tenantId до аутентификации (см. миграцию 20260826190000).
   */
  async staffPinLogin(deviceId: string, pin: string): Promise<AuthTokens> {
    const resolved = await this.prisma.$queryRaw<Array<{ tenantId: string | null }>>`
      SELECT auth_tenant_for_device(${deviceId}) AS "tenantId"
    `
    const tenantId = resolved[0]?.tenantId ?? null

    if (tenantId === null) {
      throw this.rejected('устройство не зарегистрировано или отозвано', {
        device: maskDevice(deviceId),
      })
    }

    const staff = await this.prisma.forTenant(tenantId, async (tx) => {
      const device = await tx.staffDevice.findFirst({
        where: { deviceId, tenantId, isActive: true, revokedAt: null },
        select: { id: true, staffId: true },
      })

      if (device === null) {
        throw this.rejected('устройство не найдено внутри заведения', {
          device: maskDevice(deviceId),
        })
      }

      const found = await tx.staff.findFirst({
        where: { id: device.staffId, tenantId, isActive: true },
      })

      if (found === null || found.pinHash === null) {
        throw this.rejected('сотрудник неактивен или у него нет PIN', { staffId: device.staffId })
      }

      return { ...found, pinHash: found.pinHash }
    })

    return this.openByPin(tenantId, staff, pin, deviceId)
  }

  /**
   * Вход с подключённого планшета: имя из списка и PIN. docs/02, раздел 1.4.4.
   *
   * Код ошибки здесь, в отличие от входа по коду устройства, называет причину:
   * планшет уже доказал, что он из заведения, и скрывать от него «PIN не подошёл»
   * значит оставить кассира гадать, сломан планшет или палец.
   */
  async tabletLogin(input: TabletLoginInput): Promise<AuthTokens> {
    const tablet = await this.tablets.resolve(input.tabletKey)

    const staff = await this.prisma.forTenant(tablet.tenantId, async (tx) =>
      tx.staff.findFirst({
        // Те же условия, что у списка имён: владельца на планшете нет.
        where: {
          id: input.staffId,
          tenantId: tablet.tenantId,
          isActive: true,
          role: { in: ['CASHIER', 'MANAGER'] },
        },
      }),
    )

    try {
      if (staff === null || staff.pinHash === null) {
        throw this.rejected('сотрудника нет среди тех, кто входит с планшета', {
          staffId: input.staffId,
        })
      }
      return await this.openByPin(
        tablet.tenantId,
        { ...staff, pinHash: staff.pinHash },
        input.pin,
        tabletDeviceId(tablet.id),
      )
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) {
        throw error
      }
      throw new UnauthorizedException({
        error: {
          code: 'PIN_INVALID',
          message: `PIN не подошёл. После ${PIN_MAX_ATTEMPTS} ошибок подряд вход закрывается на ${PIN_LOCK_MINUTES} минут. Забыли PIN — новый задаст владелец`,
        },
      })
    }
  }

  /** PIN проверен — открыть сессию; нет — посчитать попытку и отказать. */
  private async openByPin(
    tenantId: string,
    staff: { id: string; displayName: string; role: Role; pinHash: string },
    pin: string,
    deviceId: string,
  ): Promise<AuthTokens> {
    // Попытка занимает место в счётчике ДО проверки PIN (см. reserveAttempt).
    const attempts = await this.reserveAttempt(tenantId, staff.id)

    if (attempts === null) {
      throw this.rejected('вход временно заблокирован после серии неудач', { staffId: staff.id })
    }

    if (!(await verifyPin(pin, staff.pinHash))) {
      await this.settleFailure(tenantId, staff.id, attempts)
      throw this.rejected('неверный PIN', { staffId: staff.id, attempts })
    }

    return this.prisma.forTenant(tenantId, async (tx) => {
      await tx.staff.update({
        where: { id: staff.id },
        data: { pinFailedAttempts: 0, pinLockedUntil: null, lastSeenAt: new Date() },
      })

      return this.issueTokens(tx, {
        tenantId,
        staffId: staff.id,
        displayName: staff.displayName,
        role: staff.role,
        deviceId,
        familyId: randomUUID(),
        parentId: null,
      })
    })
  }

  /**
   * Занимает одну попытку входа сотрудника — атомарно, ДО проверки PIN или пароля.
   *
   * Раньше счётчик читался в транзакции входа, а штраф записывал прочитанное
   * значение плюс один. Пачка из двухсот одновременных запросов читала одно и то же
   * число и записывала его же плюс один: блокировка наступала после пяти «раундов»,
   * то есть через тысячу попыток, и пароль владельца перебирался за часы.
   *
   * Теперь каждая попытка прибавляет единицу одним UPDATE с условием «не заблокирован
   * и меньше пяти». Пятерых пропускает база, шестой получает отказ, сколько бы
   * запросов ни пришло одновременно. Возвращает номер попытки или null, если
   * сотрудник заблокирован или попытки кончились.
   */
  private async reserveAttempt(tenantId: string, staffId: string): Promise<number | null> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const now = new Date()
      const { count } = await tx.staff.updateMany({
        where: {
          id: staffId,
          tenantId,
          pinFailedAttempts: { lt: PIN_MAX_ATTEMPTS },
          OR: [{ pinLockedUntil: null }, { pinLockedUntil: { lte: now } }],
        },
        data: { pinFailedAttempts: { increment: 1 } },
      })

      if (count === 0) {
        return null
      }

      const row = await tx.staff.findFirst({
        where: { id: staffId, tenantId },
        select: { pinFailedAttempts: true },
      })

      return row?.pinFailedAttempts ?? PIN_MAX_ATTEMPTS
    })
  }

  /**
   * Неудачная попытка уже посчитана в reserveAttempt. Если она была последней
   * из разрешённых — ставим блокировку и обнуляем счётчик: он начнёт заново
   * после её снятия. Отдельной транзакцией, чтобы пережить отказ.
   */
  private async settleFailure(tenantId: string, staffId: string, attempts: number): Promise<void> {
    if (attempts < PIN_MAX_ATTEMPTS) {
      return
    }

    await this.prisma.forTenant(tenantId, async (tx) => {
      await tx.staff.updateMany({
        where: { id: staffId, tenantId },
        data: {
          pinFailedAttempts: 0,
          pinLockedUntil: new Date(Date.now() + PIN_LOCK_MINUTES * 60_000),
        },
      })
    })
  }

  /**
   * Вход владельца и менеджера по почте и паролю.
   *
   * Заведение определяется почтой, а не телом запроса: `auth_tenant_for_email`
   * — единственный способ узнать tenantId до аутентификации (миграция
   * 20260918200000), как `auth_tenant_for_device` для кассира.
   *
   * Единый отказ и здесь: не важно, нет такой почты, у сотрудника нет пароля
   * или пароль неверный — наружу один 401. Разница выдала бы, какие адреса
   * заведены.
   */
  async staffEmailLogin(email: string, password: string): Promise<AuthTokens> {
    const { tenantId, staff } = await this.checkPassword(email, password)

    return this.prisma.forTenant(tenantId, (tx) => this.passwordSession(tx, tenantId, staff))
  }

  /**
   * Сессия после верного пароля: счётчик неудач сброшен, `lastSeenAt` — сейчас.
   * `extra` — что ещё записать сотруднику в той же строке (связка с POSik).
   */
  private async passwordSession(
    tx: Prisma.TransactionClient,
    tenantId: string,
    staff: SignInRow,
    extra: Prisma.StaffUpdateInput = {},
    session: SessionOrigin = {},
  ): Promise<AuthTokens> {
    return this.openSession(
      tx,
      tenantId,
      staff,
      { pinFailedAttempts: 0, pinLockedUntil: null, ...extra },
      session,
    )
  }

  /** Новая сессия без устройства: пароль, билет POSik, переключатель заведений. */
  private async openSession(
    tx: Prisma.TransactionClient,
    tenantId: string,
    staff: SignInRow,
    extra: Prisma.StaffUpdateInput = {},
    session: SessionOrigin = {},
  ): Promise<AuthTokens> {
    await tx.staff.update({
      where: { id: staff.id },
      data: { lastSeenAt: new Date(), ...extra },
    })

    return this.issueTokens(tx, {
      tenantId,
      staffId: staff.id,
      displayName: staff.displayName,
      role: staff.role,
      deviceId: null,
      familyId: randomUUID(),
      parentId: null,
      ...session,
    })
  }

  /**
   * Свой аккаунт: почта входа и задан ли пароль. За гвардом сотрудник есть всегда;
   * null-actorId — страховка от вызова мимо гварда.
   */
  async accountState(): Promise<AccountState> {
    const { staff } = await this.currentStaff()

    return { email: staff.email, hasPassword: staff.passwordHash !== null }
  }

  /**
   * Сменить СВОЙ пароль. Есть старый — проверяем его; нет (владелец из POSik) — ставим
   * первый без проверки. Новый хешируется тем же scrypt, что и вход. Пишется в аудит,
   * самого пароля там нет. docs/02, раздел 1.6; docs/05, раздел 2.
   */
  async changePassword(input: ChangePasswordInput): Promise<AccountState> {
    const { tenantId, staff } = await this.currentStaff()

    if (staff.passwordHash !== null) {
      if (
        input.currentPassword === undefined ||
        !(await verifyPin(input.currentPassword, staff.passwordHash))
      ) {
        throw new BadRequestException({
          error: { code: 'CURRENT_PASSWORD_INVALID', message: 'Текущий пароль не подошёл' },
        })
      }
      if (input.currentPassword === input.newPassword) {
        throw new BadRequestException({
          error: { code: 'SAME_PASSWORD', message: 'Новый пароль совпадает с текущим' },
        })
      }
    }

    const passwordHash = await hashPin(input.newPassword)
    const familyId = TenantContext.get()?.familyId ?? null
    await this.prisma.forTenant(tenantId, async (tx) => {
      await tx.staff.update({ where: { id: staff.id }, data: { passwordHash } })
      // Пароль меняют и потому, что его узнал чужой: остальные входы закрываются, этот остаётся.
      await tx.session.updateMany({
        where: {
          tenantId,
          staffId: staff.id,
          revokedAt: null,
          ...(familyId === null ? {} : { familyId: { not: familyId } }),
        },
        data: { revokedAt: new Date(), revokedReason: 'PASSWORD_CHANGED' },
      })
    })
    await this.audit.write({
      action: 'STAFF_PASSWORD_CHANGED',
      actorType: actorFor(staff.role),
      actorId: staff.id,
      entityType: 'staff',
      entityId: staff.id,
    })

    return { email: staff.email, hasPassword: true }
  }

  /** Сотрудник текущего запроса целиком. Нет контекста или сотрудника — 401. */
  private async currentStaff() {
    const ctx = TenantContext.get()

    if (ctx === undefined || ctx.actorId === null) {
      throw new UnauthorizedException({
        error: { code: 'UNAUTHENTICATED', message: 'Нет действующего сотрудника' },
      })
    }

    const { tenantId, actorId } = ctx
    const staff = await this.prisma.forTenant(tenantId, (tx) =>
      tx.staff.findFirst({ where: { id: actorId, tenantId, isActive: true } }),
    )

    if (staff === null) {
      throw new UnauthorizedException({
        error: { code: 'UNAUTHENTICATED', message: 'Сотрудник не найден' },
      })
    }

    return { tenantId, staff }
  }

  /**
   * Почта и пароль сотрудника — общая часть входа по паролю и привязки к POSik.
   * Счётчик попыток и блокировка — те же; отказ — тот же безликий 401.
   */
  private async checkPassword(email: string, password: string) {
    const resolved = await this.prisma.$queryRaw<Array<{ tenantId: string | null }>>`
      SELECT auth_tenant_for_email(${email}) AS "tenantId"
    `
    const tenantId = resolved[0]?.tenantId ?? null

    if (tenantId === null) {
      // Почты нет — но время тратим как на настоящую проверку: без этого
      // по скорости ответа перебирают, какие адреса заведены.
      await this.burnPassword(password)
      throw this.rejected('почта не найдена или у сотрудника нет пароля', {})
    }

    const staff = await this.prisma.forTenant(tenantId, (tx) =>
      tx.staff.findFirst({ where: { email, tenantId, isActive: true } }),
    )

    if (staff === null || staff.passwordHash === null) {
      // scrypt не считался — выравниваем время, чтобы не выдать, какие почты заведены.
      await this.burnPassword(password)
      throw this.rejected('вход по почте отклонён', { outcome: 'NO_STAFF' })
    }

    // Попытка занимает место в счётчике ДО проверки пароля (см. reserveAttempt).
    const attempts = await this.reserveAttempt(tenantId, staff.id)

    if (attempts === null) {
      throw this.rejected('вход по почте отклонён', { outcome: 'LOCKED' })
    }

    if (!(await verifyPin(password, staff.passwordHash))) {
      await this.settleFailure(tenantId, staff.id, attempts)
      throw this.rejected('вход по почте отклонён', { outcome: 'MISMATCH' })
    }

    return { tenantId, staff }
  }

  /**
   * Вход из POSik по одноразовому билету — без пароля (`pos-ticket.ts`).
   *
   * Заведение — по связке кассы из билета, человек — по связке `Staff.posUserId`
   * внутри этого заведения, никогда по почте. ВЛАДЕЛЬЦА СЕТИ пускаем сразу
   * (`confirmNetworkOwner`): первый вариант просил один раз пароль, а у владельца его
   * не было вовсе — только PIN, и форма стала тупиком (16.12.2026).
   *
   * `others` — билеты остальных его заведений: по ним готовится переключатель.
   * Каждый проверяется своим ключом связки, поэтому билет одного заведения
   * не открывает другое. Не прошёл — заведения просто нет в переключателе.
   *
   * Связки нет и поставить её нельзя — 403 `POS_TICKET_LINK_REQUIRED` с пропуском
   * на привязку паролем. Отказы подписи, срока и повтора — безликий 401.
   */
  async staffPosTicketLogin(
    ticket: string,
    others: readonly string[],
    meta: RequestMeta,
  ): Promise<AuthTokens> {
    const { tenantId, merchantId, claims } = await this.openPosTicket(ticket)
    const owner = await this.confirmNetworkOwner(tenantId, claims, meta)

    for (const other of others) {
      try {
        const opened = await this.openPosTicket(other)
        if (opened.claims.posUserId === claims.posUserId) {
          await this.confirmNetworkOwner(opened.tenantId, opened.claims, meta)
        }
      } catch (error) {
        // Соседнее заведение не должно мешать войти в то, чью кнопку нажали.
        // Причину отказа билета уже записал openPosTicket.
        if (!(error instanceof UnauthorizedException)) {
          this.logger.error('Заведение сети не связано', error instanceof Error ? error.stack : '')
        }
      }
    }

    const staff =
      owner ??
      (await this.prisma.forTenant(tenantId, (tx) =>
        tx.staff.findFirst({ where: { tenantId, isActive: true, posUserId: claims.posUserId } }),
      ))

    if (staff === null) {
      throw new ForbiddenException({
        error: {
          code: 'POS_TICKET_LINK_REQUIRED',
          message:
            'Один раз войдите почтой и паролем этого заведения — дальше вход из POSik будет без пароля.',
          details: {
            linkToken: signPosLinkToken(this.secret, {
              tenantId,
              posUserId: claims.posUserId,
              posVenueId: claims.posVenueId,
              jti: claims.jti,
              isNetworkOwner: claims.isNetworkOwner,
            }),
          },
        },
      })
    }

    let tokens: AuthTokens
    try {
      tokens = await this.prisma.forTenant(tenantId, (tx) =>
        this.openSession(
          tx,
          tenantId,
          staff,
          {},
          // jti — id первой сессии: повторный обмен упрётся в первичный ключ.
          { sessionId: claims.jti, posOwnerId: owner === null ? null : claims.posUserId },
        ),
      )
    } catch (error) {
      // Единственная уникальная вставка этой транзакции — сессия с id = jti (`staff.update` ключей не трогает).
      if (isUniqueViolation(error)) {
        throw this.rejected('билет уже использован', { merchantId, jti: claims.jti })
      }
      throw error
    }

    await this.audit.write({
      action: 'POS_TICKET_SIGNED_IN',
      actorType: actorTypeOf(staff.role),
      actorId: staff.id,
      tenantId,
      entityType: 'Session',
      entityId: claims.jti,
      newValue: {
        posUserId: claims.posUserId,
        posVenueId: claims.posVenueId,
        posMerchantId: merchantId,
      },
      ...meta,
    })

    return tokens
  }

  /** Билет → заведение и человек. Подпись, срок и связка проверены; повтор ловит сессия. */
  private async openPosTicket(
    ticket: string,
  ): Promise<{ tenantId: string; merchantId: string; claims: PosTicketClaims }> {
    const ticketSecret = getEnv().posTicketSecret
    if (ticketSecret.length === 0) {
      throw this.rejected('вход по билету выключен: POS_LOYALTY_TICKET_SECRET не задан')
    }

    const merchantId = peekMerchant(ticket)
    if (merchantId === null) {
      throw this.rejected('билет без связки кассы')
    }

    // Через функцию SECURITY DEFINER, как у вебхуков кассы: политика RLS на
    // PosLink требует объявленного заведения, а его-то мы и ищем. Отдаёт только
    // действующую связку.
    const links = await this.prisma.$queryRaw<Array<{ tenantId: string; webhookSecret: string }>>`
      SELECT * FROM pos_link_for_merchant(${merchantId}::text)
    `
    const link = links[0]
    if (link === undefined) {
      throw this.rejected('связка кассы не найдена или отозвана', { merchantId })
    }

    try {
      const claims = verifyPosTicket(ticket, posTicketKey(ticketSecret, link.webhookSecret))
      return { tenantId: link.tenantId, merchantId, claims }
    } catch (error) {
      throw this.rejected('билет не прошёл проверку', {
        merchantId,
        reason: error instanceof PosTicketError ? error.message : 'неизвестно',
      })
    }
  }

  /**
   * Подтвердить владельца сети в этом заведении — без пароля. Возвращает строку
   * владельца, которой он работает, или null: дальше решит связка по паролю.
   *
   * ЧЕМ ПОДТВЕРЖДЕНО: билет подписан ключом связки, который владелец заведения сам
   * отдал своей кассе, и в нём POSitive ручается, что человек — владелец сети (`own`).
   * Каждый билет продлевает доступ (`ownerAccessUntil`).
   *
   * Строку владельца берём, только если выбирать не из кого: активный владелец в
   * заведении РОВНО ОДИН. Отозванный в «Команде» билетом не возвращается. Владельца
   * сами не заводим.
   */
  private async confirmNetworkOwner(
    tenantId: string,
    claims: PosTicketClaims,
    meta: RequestMeta,
  ): Promise<SignInRow | null> {
    if (!claims.isNetworkOwner) {
      return null
    }

    const { owner, isNew } = await this.prisma.forTenant(tenantId, async (tx) => {
      const access = await tx.posOwnerAccess.findUnique({
        where: { tenantId_posUserId: { tenantId, posUserId: claims.posUserId } },
        include: { staff: true },
      })
      if (access !== null && access.revokedAt !== null) {
        return { owner: null, isNew: false }
      }

      let row: SignInRow | undefined
      if (access?.staff.isActive === true && access.staff.role === 'OWNER') {
        row = access.staff
      } else {
        const owners = await tx.staff.findMany({
          where: { tenantId, role: 'OWNER', isActive: true },
          take: 2,
        })
        row = owners.length === 1 ? owners[0] : undefined
      }
      if (row === undefined) {
        return { owner: null, isNew: false }
      }

      await this.grantOwnerAccess(tx, tenantId, claims.posUserId, row.id)
      return { owner: row, isNew: access?.staffId !== row.id }
    })

    if (owner !== null && isNew) {
      await this.audit.write({
        action: 'POS_USER_LINKED',
        actorType: 'SYSTEM',
        tenantId,
        entityType: 'Staff',
        entityId: owner.id,
        newValue: {
          posUserId: claims.posUserId,
          posVenueId: claims.posVenueId,
          by: 'NETWORK_OWNER_TICKET',
        },
        ...meta,
      })
    }

    return owner
  }

  /** Открыть или продлить доступ владельца сети к строке владельца заведения. */
  private async grantOwnerAccess(
    tx: Prisma.TransactionClient,
    tenantId: string,
    posUserId: string,
    staffId: string,
  ): Promise<void> {
    const grant = { staffId, expiresAt: ownerAccessUntil(), revokedAt: null }
    await tx.posOwnerAccess.upsert({
      where: { tenantId_posUserId: { tenantId, posUserId } },
      create: { tenantId, posUserId, ...grant },
      update: grant,
    })
  }

  /**
   * Заведения владельца сети — для переключателя. Вошёл паролем или PIN — человека
   * POSitive в сессии нет, и список пуст: пароль одного заведения не открывает сеть.
   */
  async ownerVenues(session: OwnerSession): Promise<OwnerVenue[]> {
    return (await ownerNetworkVenues(this.prisma, session)).map(({ tenantId, brandName }) => ({
      tenantId,
      brandName,
    }))
  }

  /**
   * Перейти в другое своё заведение: обычная сессия владельца ТОГО заведения.
   * Токен по-прежнему на одно заведение — изоляция по tenantId и RLS не меняется.
   */
  async switchVenue(
    session: OwnerSession,
    targetTenantId: string,
    meta: RequestMeta,
  ): Promise<AuthTokens> {
    const venue = (await ownerNetworkVenues(this.prisma, session)).find(
      (item) => item.tenantId === targetTenantId,
    )
    if (venue === undefined) {
      // Чужое неотличимо от несуществующего.
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Заведение не найдено' },
      })
    }

    const tokens = await this.prisma.forTenant(venue.tenantId, async (tx) => {
      const staff = await tx.staff.findUniqueOrThrow({ where: { id: venue.staffId } })
      return this.openSession(tx, venue.tenantId, staff, {}, { posOwnerId: session.posOwnerId })
    })

    await this.audit.write({
      action: 'VENUE_SWITCHED',
      actorType: 'OWNER',
      actorId: venue.staffId,
      tenantId: venue.tenantId,
      entityType: 'Staff',
      entityId: venue.staffId,
      newValue: { fromTenantId: session.tenantId, posUserId: session.posOwnerId },
      ...meta,
    })

    return tokens
  }

  /**
   * До какого числа открыта сеть: ближайший срок среди её заведений. null — вход паролем.
   * Приложение напоминает заранее, а не молча теряет заведения.
   */
  async networkAccess(session: OwnerSession): Promise<OwnerNetworkAccess> {
    const { posOwnerId } = session
    if (posOwnerId === null) {
      return { until: null }
    }

    const rows = await Promise.all(
      (await ownerNetworkVenues(this.prisma, session)).map((venue) =>
        this.prisma.forTenant(venue.tenantId, (tx) =>
          tx.posOwnerAccess.findUnique({
            where: { tenantId_posUserId: { tenantId: venue.tenantId, posUserId: posOwnerId } },
            select: { expiresAt: true },
          }),
        ),
      ),
    )
    const times = rows.flatMap((row) => (row === null ? [] : [row.expiresAt.getTime()]))

    return { until: times.length === 0 ? null : new Date(Math.min(...times)).toISOString() }
  }

  /** Код для приложения «Владелец». Выдаёт только сессия, подтверждённая POSik. */
  async createOwnerCode(session: OwnerSession): Promise<OwnerCodeCreated> {
    return this.ownerCodes.create(await this.confirmedOwner(session))
  }

  async ownerCodeState(session: OwnerSession, id: string): Promise<OwnerCodeState> {
    return this.ownerCodes.state(id, await this.confirmedOwner(session))
  }

  /** «Это мой телефон» / «Не мой» — на странице, показавшей код. */
  async decideOwnerCode(
    session: OwnerSession,
    id: string,
    allow: boolean,
    meta: RequestMeta,
  ): Promise<OwnerCodeState> {
    const owner = await this.confirmedOwner(session)
    const decided = this.ownerCodes.decide(id, owner, allow)
    if (decided === null) {
      throw ownerCodeClosed()
    }

    await this.audit.write({
      action: allow ? 'OWNER_APP_ALLOWED' : 'OWNER_APP_REFUSED',
      actorType: 'OWNER',
      actorId: owner.staffId,
      tenantId: owner.tenantId,
      entityType: 'Staff',
      entityId: owner.staffId,
      newValue: { posUserId: owner.posOwnerId, device: decided.device },
      ...meta,
    })

    return this.ownerCodes.state(id, owner)
  }

  /** Приложение ввело код. Входа ещё нет — только ключ, с которым его ждут. */
  claimOwnerCode(code: string, meta: RequestMeta): OwnerCodeClaimed {
    const result = this.ownerCodes.claim(code, deviceLabel(meta.userAgent), meta.ip ?? 'неизвестен')

    if (result.kind === 'limited') {
      throw new HttpException(
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'Слишком много неверных кодов. Подождите десять минут',
          },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }
    if (result.kind === 'missing') {
      this.logger.warn('Приложение не подключено: код неверен, использован или истёк')
      throw ownerCodeClosed()
    }

    return {
      claimToken: result.claimToken,
      expiresAt: new Date(result.expiresAt).toISOString(),
    }
  }

  /**
   * Приложение забирает вход. Доступ владельца сети проверяется ЕЩЁ РАЗ: между кодом
   * и этим запросом его могли отозвать. Срок доступа вход по коду не продлевает —
   * продлевает только билет POSik.
   */
  async redeemOwnerCode(claimToken: string, meta: RequestMeta): Promise<OwnerCodeRedeemed> {
    const result = this.ownerCodes.redeem(claimToken)

    if (result.kind === 'waiting') {
      return { tokens: null }
    }
    if (result.kind === 'closed') {
      throw ownerCodeClosed()
    }

    const { tenantId, staffId, posOwnerId } = result.owner
    await this.confirmedOwner(result.owner)

    const tokens = await this.prisma.forTenant(tenantId, async (tx) => {
      const staff = await tx.staff.findUniqueOrThrow({ where: { id: staffId } })
      return this.openSession(tx, tenantId, staff, {}, { sessionId: result.id, posOwnerId })
    })

    await this.audit.write({
      action: 'OWNER_APP_CONNECTED',
      actorType: 'OWNER',
      actorId: staffId,
      tenantId,
      entityType: 'Session',
      entityId: result.id,
      newValue: { posUserId: posOwnerId },
      ...meta,
    })

    return { tokens }
  }

  /** Живой владелец сети из этой сессии. Пароль, отозванный и просроченный доступ — 403. */
  private async confirmedOwner(session: OwnerSession): Promise<OwnerCodeOwner> {
    const { tenantId, staffId, posOwnerId } = session
    if (posOwnerId === null || (await ownerNetworkVenues(this.prisma, session)).length === 0) {
      throw ownerNetworkRequired()
    }
    return { tenantId, staffId, posOwnerId }
  }

  /**
   * Привязка «человек POSitive = этот сотрудник» входом по паролю (15.12.2026).
   *
   * Пропуск из отказа `POS_TICKET_LINK_REQUIRED` говорит, КАКОЕ заведение и КАКОЙ
   * человек POSitive; почта и пароль — какой сотрудник. Почта другого заведения
   * не привязывается даже с верным паролем: кнопка вела в это заведение.
   *
   * Человек уже был привязан к другому сотруднику этого заведения — связка
   * переезжает (одна на заведение), старая снимается в той же транзакции и
   * попадает в аудит. После привязки — обычная сессия, как после пароля.
   */
  async staffPosLink(
    linkToken: string,
    email: string,
    password: string,
    meta: RequestMeta,
  ): Promise<AuthTokens> {
    let claims
    try {
      claims = verifyPosLinkToken(linkToken, this.secret)
    } catch (error) {
      this.logger.warn(
        `Пропуск на привязку не принят: ${error instanceof PosTicketError ? error.message : 'неизвестно'}`,
      )
      throw linkExpired()
    }

    const { tenantId, staff } = await this.checkPassword(email, password)

    if (tenantId !== claims.tenantId) {
      // Пароль верный — это не попытка подбора; счётчик того сотрудника не копим.
      await this.prisma.forTenant(tenantId, (tx) =>
        tx.staff.update({ where: { id: staff.id }, data: { pinFailedAttempts: 0 } }),
      )
      throw new ForbiddenException({
        error: {
          code: 'POS_LINK_OTHER_TENANT',
          message:
            'Эта почта — сотрудник другого заведения лояльности. Войдите почтой того заведения, куда ведёт кнопка в POSik.',
        },
      })
    }

    // Владелец сети паролем подтвердил строку владельца — получает доступ владельца сети
    // (и возвращает отозванный), а не место единственного человека этой строки.
    const asOwner = claims.isNetworkOwner && staff.role === 'OWNER'

    const linked = await this.prisma
      .forTenant(tenantId, async (tx) => {
        // id сессии = jti билета: пропуск одноразовый, как и сам билет.
        const sessionId = claims.jti
        if (asOwner) {
          await this.grantOwnerAccess(tx, tenantId, claims.posUserId, staff.id)
          const origin = { sessionId, posOwnerId: claims.posUserId }
          return {
            replaced: null,
            tokens: await this.passwordSession(tx, tenantId, staff, {}, origin),
          }
        }

        // Одна связка на заведение: у прежнего сотрудника снимаем ДО записи — иначе UNIQUE.
        const previous = await tx.staff.findFirst({
          where: { tenantId, posUserId: claims.posUserId, id: { not: staff.id } },
          select: { id: true },
        })
        if (previous !== null) {
          await tx.staff.update({
            where: { id: previous.id },
            data: { posUserId: null, posUserLinkedAt: null },
          })
        }

        const link = { posUserId: claims.posUserId, posUserLinkedAt: new Date() }
        return {
          replaced: previous?.id ?? null,
          tokens: await this.passwordSession(tx, tenantId, staff, link, { sessionId }),
        }
      })
      .catch((error: unknown) => {
        // Два уникальных ключа: id сессии (пропуск уже использован) и (tenantId, posUserId)
        // (параллельная привязка того же человека). В обоих случаях — нажать кнопку заново.
        if (isUniqueViolation(error)) {
          this.logger.warn(
            `Привязка к POSik отклонена: повтор пропуска или гонка, jti ${claims.jti}`,
          )
          throw linkExpired()
        }
        throw error
      })
    const { tokens, replaced } = linked

    await this.audit.write({
      action: 'POS_USER_LINKED',
      actorType: actorTypeOf(staff.role),
      actorId: staff.id,
      tenantId,
      entityType: 'Staff',
      entityId: staff.id,
      // Что связка вытеснила: у другого сотрудника — этого человека, у этого — другого человека.
      oldValue:
        asOwner || (replaced === null && staff.posUserId === null)
          ? null
          : { staffId: replaced, posUserId: staff.posUserId },
      newValue: { posUserId: claims.posUserId, posVenueId: claims.posVenueId },
      ...meta,
    })

    return tokens
  }

  /**
   * Холостой прогон scrypt, чтобы отказ по несуществующей почте занимал
   * столько же, сколько настоящая проверка. Хеш считается один раз и от
   * случайного значения — совпасть с ним нельзя.
   */
  private async burnPassword(password: string): Promise<void> {
    this.dummyHash ??= hashPin(randomBytes(16).toString('hex'))
    await verifyPin(password, await this.dummyHash)
  }

  /**
   * Обновление сессии с ротацией.
   *
   * ПОВТОРНОЕ ИСПОЛЬЗОВАНИЕ ОТОЗВАННОГО REFRESH — СИГНАЛ КРАЖИ, а не ошибка
   * клиента; исключение одно — ответ не доехал (`common/session/replay`). Отзывается ВСЯ цепочка (`familyId`), а не одно звено: если токен
   * украли, у вора и у владельца на руках разные звенья одной цепочки, и
   * отозвать надо обоих — законный владелец переживёт повторный вход,
   * вор не получит ничего (docs/05, раздел 2).
   *
   * tenantId лежит внутри подписанного refresh: без него запрос к сессиям не
   * прошёл бы RLS, а принимать заведение от клиента непроверенным нельзя.
   */
  async refresh(refreshToken: string): Promise<AuthTokens> {
    const claims = this.readRefresh(refreshToken)
    if (claims === null) {
      throw this.rejected('refresh не прошёл проверку подписи или срока')
    }

    const tokenHash = hashToken(refreshToken)

    const attempt = await this.prisma.forTenant(claims.tenantId, async (tx) => {
      const found = await tx.session.findFirst({
        where: { refreshTokenHash: tokenHash, tenantId: claims.tenantId },
        select: { id: true, staffId: true },
      })

      if (found === null) {
        throw this.rejected('сессия не найдена', { sessionId: claims.sessionId })
      }

      // Обновления одного сотрудника — по очереди, и со сменой пароля или PIN тоже: она
      // меняет ту же строку раньше, чем гасит сессии. Звено читаем уже под блокировкой.
      await lockStaff(tx, found.staffId)
      const session = await tx.session.findUniqueOrThrow({ where: { id: found.id } })
      const chain = { tenantId: claims.tenantId, familyId: session.familyId }
      const undelivered =
        session.revokedAt === null
          ? null
          : await undeliveredLink(tx.session, chain, session, new Date())

      if (session.revokedAt !== null && undelivered === null) {
        // Кража. Но гасить цепочку ЗДЕСЬ нельзя: мы внутри транзакции, из
        // которой сейчас полетит отказ, и он откатит отзыв вместе с собой.
        // Та же ловушка, что со счётчиком неудачных PIN — и обнаружилась она
        // тоже тестом: украденный токен отвергался, а цепочка оставалась живой,
        // то есть вор просто пробовал следующее звено.
        return {
          outcome: 'REUSE_DETECTED' as const,
          familyId: session.familyId,
          staffId: session.staffId,
        }
      }

      if (session.expiresAt <= new Date()) {
        throw this.rejected('срок сессии истёк', { sessionId: session.id })
      }

      const tabletId = tabletOfDevice(session.deviceId)
      const staff =
        session.staffId === null
          ? null
          : await tx.staff.findFirst({
              where: {
                id: session.staffId,
                tenantId: claims.tenantId,
                isActive: true,
                // Доступ владельца сети отозван или истёк — сессия дальше не живёт.
                ...(session.posOwnerId === null
                  ? {}
                  : { posOwnerAccesses: liveOwnerAccess(session.posOwnerId) }),
                ...(tabletId === null ? {} : { tenant: liveTablet(tabletId) }),
              },
            })

      if (staff === null) {
        throw this.rejected('сотрудник сессии неактивен', { sessionId: session.id })
      }

      const now = new Date()
      await tx.session.update({
        where: { id: undelivered?.id ?? session.id },
        data: {
          usedAt: undelivered === null ? now : null,
          revokedAt: now,
          revokedReason: undelivered === null ? ROTATED : SUPERSEDED,
        },
      })

      const tokens = await this.issueTokens(tx, {
        tenantId: claims.tenantId,
        staffId: staff.id,
        displayName: staff.displayName,
        role: staff.role,
        deviceId: session.deviceId,
        familyId: session.familyId,
        parentId: undelivered?.id ?? session.id,
        posOwnerId: session.posOwnerId,
      })

      return { outcome: 'OK' as const, tokens }
    })

    if (attempt.outcome === 'REUSE_DETECTED') {
      await this.revokeFamily(claims.tenantId, attempt.familyId, attempt.staffId)
      throw this.rejected('повторное использование отозванного refresh', {
        familyId: attempt.familyId,
      })
    }

    return attempt.tokens
  }

  /**
   * Выход: цепочка гаснет целиком, вместе с уже выданным токеном доступа.
   *
   * Предъявитель любого звена может только закрыть вход — открыть им нечего, поэтому годится
   * и погашенное. Негодный токен — тоже успех: выйти нельзя «не суметь».
   */
  async logout(refreshToken: string): Promise<void> {
    const claims = this.readRefresh(refreshToken)
    if (claims === null) {
      return
    }

    const { tenantId, familyId } = claims
    await this.prisma.forTenant(tenantId, async (tx) => {
      const link = await tx.session.findFirst({
        where: { tenantId, familyId },
        select: { staffId: true },
      })
      await lockStaff(tx, link?.staffId ?? null)
      await tx.session.updateMany({
        where: { tenantId, familyId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'LOGOUT' },
      })
    })
  }

  /** Подпись, срок и поля refresh. Заведению и цепочке из него верим: подписали мы. */
  private readRefresh(refreshToken: string): RefreshClaims | null {
    try {
      const raw = jwt.verify(refreshToken, this.secret, { algorithms: ['HS256'] }) as Record<
        string,
        unknown
      >
      const { tenantId, sessionId, familyId } = raw
      return typeof tenantId === 'string' &&
        typeof sessionId === 'string' &&
        typeof familyId === 'string'
        ? { tenantId, sessionId, familyId }
        : null
    } catch {
      return null
    }
  }

  /**
   * Гасит всю цепочку сессий одного входа.
   *
   * Именно всю, а не украденное звено: у вора и у законного владельца на руках
   * разные звенья одной цепочки, и определить, кто из них кто, невозможно.
   * Владелец переживёт повторный вход, вор не получит ничего (docs/05, раздел 2).
   *
   * Отдельная транзакция по той же причине, что и штраф за PIN: вызывающий
   * сразу после этого бросает отказ, и запись внутри его транзакции откатилась бы.
   */
  private async revokeFamily(
    tenantId: string,
    familyId: string,
    staffId: string | null,
  ): Promise<void> {
    const revoked = await this.prisma.forTenant(tenantId, async (tx) => {
      // В очередь с обновлениями: звено, выданное в этот же миг, иначе уцелело бы.
      await lockStaff(tx, staffId)
      return tx.session.updateMany({
        where: { tenantId, familyId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'TOKEN_REUSED' },
      })
    })

    if (revoked.count === 0) {
      // Цепочку уже погасили выходом, увольнением или прошлым повтором — тревожиться не о чем.
      return
    }

    this.logger.error(
      `Повторное использование отозванного refresh: цепочка ${familyId} погашена ` +
        `целиком, звеньев отозвано ${revoked.count}. ` +
        'Сигнал в risk-модуль появится вместе с ним.',
    )
  }

  private async issueTokens(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string
      staffId: string
      displayName: string
      role: Role
      deviceId: string | null
      familyId: string
      parentId: string | null
      /**
       * Задаёт только вход по билету POSik: id сессии = jti билета, и НА ЭТОМ держится защита от повтора —
       * второй обмен падает на первичном ключе `Session`. Отдельной таблицы использованных билетов нет
       * сознательно (миграция ради того, что уже даёт первичный ключ). Сессии не удаляются, а отзываются,
       * так что строка переживает минуту жизни билета с запасом.
       */
      sessionId?: string
      /** Владелец сети, вошедший билетом: переживает ротацию, даёт переключатель. */
      posOwnerId?: string | null
    },
  ): Promise<AuthTokens> {
    const sessionId = input.sessionId ?? randomUUID()
    // 32 байта случайности внутри подписанного токена: даже при утечке секрета
    // подобрать конкретную сессию по хешу невозможно.
    const nonce = randomBytes(32).toString('base64url')

    const refreshToken = jwt.sign(
      { tenantId: input.tenantId, sessionId, familyId: input.familyId, nonce },
      this.secret,
      { algorithm: 'HS256', expiresIn: REFRESH_TTL_SECONDS },
    )

    await tx.session.create({
      data: {
        id: sessionId,
        tenantId: input.tenantId,
        staffId: input.staffId,
        familyId: input.familyId,
        parentId: input.parentId,
        refreshTokenHash: hashToken(refreshToken),
        deviceId: input.deviceId,
        posOwnerId: input.posOwnerId ?? null,
        expiresAt: new Date(Date.now() + REFRESH_TTL_SECONDS * 1_000),
      },
    })

    const accessToken = signAccessToken(
      {
        tenantId: input.tenantId,
        actorId: input.staffId,
        role: input.role,
        posOwnerId: input.posOwnerId ?? null,
        tabletId: tabletOfDevice(input.deviceId),
        familyId: input.familyId,
      },
      this.secret,
      STAFF_ACCESS_TTL_SECONDS,
    )

    return {
      accessToken,
      refreshToken,
      expiresIn: STAFF_ACCESS_TTL_SECONDS,
      subject: {
        staffId: input.staffId,
        displayName: input.displayName,
        role: input.role,
        tenantId: input.tenantId,
      },
    }
  }
}

/** Строку берём без ключа (`NO KEY`): журнал и чеки ссылаются на неё и ждать не должны. */
const lockStaff = async (tx: Prisma.TransactionClient, staffId: string | null): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM "Staff" WHERE id = ${staffId}::text FOR NO KEY UPDATE`
}

const ownerCodeClosed = (): BadRequestException =>
  new BadRequestException({
    error: {
      code: 'OWNER_CODE_INVALID',
      message: 'Код не подошёл или устарел. Возьмите новый на странице, открытой из POSik',
    },
  })

/** Роль сотрудника → субъект аудита. */
const actorFor = (role: string | null): AuditActorType =>
  role === 'OWNER' ? 'OWNER' : role === 'MANAGER' ? 'MANAGER' : 'CASHIER'
