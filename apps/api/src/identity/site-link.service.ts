import {
  ConflictException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import {
  OrderUrl,
  orderUrlFrom,
  SITE_LINK_TTL_SECONDS,
  type CreateSiteLinkInput,
  type SiteLinkConfirmed,
  type SiteLinkCreated,
  type SiteLinkDevice,
  type SiteLinkPeek,
  type SiteLinkPoll,
  type SiteLinkStatus,
} from '@positive/contracts'

import { getEnv } from '../common/config/env'
import { hashSecret } from '../common/crypto/hash-secret'
import { AuditService } from '../core/audit.service'
import { membershipPoints, pointsOf } from '../core/points-network'
import { PrismaService } from '../core/prisma.service'
import { isUniqueViolation } from '../core/random-code'
import { siteKeyFrom } from '../integrations/site-key'
import { maskName, pickSiteTenant, type SiteTenant } from '../pos/site-card-code'
import { enrollInSiteTenants } from '../pos/site-enroll'

import { currentGuestId } from './current-guest'
import {
  newSiteLinkCode,
  newSiteLinkMark,
  newSiteLinkPollToken,
  siteLinkUrl,
  WindowCounter,
} from './site-link'

interface PollRow {
  status: SiteLinkStatus
  expiresAt: Date
  membershipId: string | null
  name: string | null
  points: number | null
  venueId: string
  venueName: string
}

interface PeekRow {
  status: SiteLinkStatus
  expiresAt: Date
  mark: string
  device: SiteLinkDevice
  tenantId: string
  venueName: string
  venues: string[]
  ordering: unknown
  returnUrl: string | null
  /** Все заведения ключа сайта — гость оформляется в каждом (`site-enroll.ts`). Наружу не отдаётся. */
  tenantIds: string[]
}

const UNAUTHORIZED = { error: { code: 'UNAUTHORIZED', message: 'Ключ сайта не принят' } }
const NOT_FOUND = { error: { code: 'NOT_FOUND', message: 'Код не найден' } }
const RATE_LIMITED = {
  error: { code: 'RATE_LIMITED', message: 'Слишком много попыток, подождите' },
}

/**
 * Привязка заказа на сайте к карте BonusOK по QR и по кнопке (31.12.2026). docs/02, раздел 5.6.17.
 *
 * Сайт заводит заявку своим ключом и получает два секрета (`code` — гостю, `pollToken` — себе). Гость
 * открывает `/l/<code>`, входит, видит заведения и знак сверки, жмёт «Подключить». Сайт опрашивает и
 * получает ровно то же, что по шести цифрам карты (`SiteCardCodeService`): участие, имя не целиком, баланс.
 *
 * Таблица закрыта роли приложения целиком — всё через функции `site_link_*` (SECURITY DEFINER): ключ сайта
 * сервису не виден, а одно подтверждение ловит UPDATE … WHERE status = 'WAITING' в самой базе.
 *
 * Отказы сайту — один 401 без причины (как у билета «Заказать»). Гостю причина нужна: «код устарел» и
 * «к заказу уже подключена карта» — разные экраны; она не выдаёт ничего, чего не знает держатель кода.
 */
@Injectable()
export class SiteLinkService {
  private readonly logger = new Logger(SiteLinkService.name)

  /** Заявок на ключ сайта: живой сайт с двумя кухнями заводит единицы в минуту. */
  private readonly created = new WindowCounter(300, 10 * 60_000)
  /** Промахов кода на адрес гостя: код 128 бит, счётчик — потолок мусора, не главный забор. */
  private readonly misses = new WindowCounter(30, 10 * 60_000)

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(
    authorization: string | undefined,
    input: CreateSiteLinkInput,
  ): Promise<SiteLinkCreated> {
    const key = siteKeyFrom(authorization)
    const keyHash = key === null ? null : hashSecret(key)
    const tenants =
      keyHash === null
        ? []
        : await this.prisma.$queryRaw<
            SiteTenant[]
          >`SELECT * FROM site_key_tenants(${keyHash}::text)`
    const tenant = pickSiteTenant(tenants, input.venue)
    if (keyHash === null || tenant === null) {
      this.logger.warn('Заявка привязки не заведена: ключ сайта не подошёл')
      throw new UnauthorizedException(UNAUTHORIZED)
    }
    if (!this.created.take(keyHash)) {
      throw new HttpException(RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS)
    }

    const code = newSiteLinkCode()
    const url = siteLinkUrl(getEnv().guestAppUrl, code)
    if (url === null) {
      // Без адреса карты гостю некуда идти — сайт покажет поле кода, как раньше.
      this.logger.error('Заявка привязки не заведена: GUEST_APP_URL не задан')
      throw new ServiceUnavailableException({
        error: { code: 'NOT_CONFIGURED', message: 'Карта гостя не настроена' },
      })
    }
    const pollToken = newSiteLinkPollToken()
    const mark = newSiteLinkMark()
    const returnUrl = await this.returnOf(tenants, input.returnTo)

    const rows = await this.prisma.$queryRaw<{ expiresAt: Date }[]>`
      SELECT * FROM site_link_create(
        ${keyHash}::text, ${tenant.tenantId}::text, ${hashSecret(code)}::text, ${hashSecret(pollToken)}::text,
        ${mark}::text, ${input.device}::text, ${SITE_LINK_TTL_SECONDS}::integer, ${returnUrl}::text
      )
    `
    const row = rows[0]
    if (row === undefined) {
      // Ключ отозвали между двумя запросами.
      throw new UnauthorizedException(UNAUTHORIZED)
    }

    return {
      code,
      pollToken,
      mark,
      expiresAt: row.expiresAt.toISOString(),
      url,
      venue: { id: tenant.tenantId, name: tenant.brandName },
    }
  }

  async poll(authorization: string | undefined, pollToken: string): Promise<SiteLinkPoll> {
    const key = siteKeyFrom(authorization)
    const rows =
      key === null
        ? []
        : await this.prisma.$queryRaw<PollRow[]>`
            SELECT * FROM site_link_poll(${hashSecret(key)}::text, ${hashSecret(pollToken)}::text)
          `
    const row = rows[0]
    if (row === undefined) {
      throw new UnauthorizedException(UNAUTHORIZED)
    }
    const confirmed = row.status === 'CONFIRMED' && row.membershipId !== null
    // Баланс сети, а не участия: копил в Kefir, заказывает в ThaiNuki — сайт показал бы ноль.
    const points = confirmed
      ? await this.prisma.forTenant(row.venueId, (tx) =>
          membershipPoints(tx, row.venueId, row.membershipId ?? ''),
        )
      : null
    return {
      status: row.status,
      expiresAt: row.expiresAt.toISOString(),
      membershipId: confirmed ? row.membershipId : null,
      name: confirmed ? maskName(row.name) : null,
      points,
      venue: { id: row.venueId, name: row.venueName },
    }
  }

  /** Без входа: страница «Где у вас BonusOK?» и шапка подтверждения. */
  async peek(code: string, who: string): Promise<SiteLinkPeek> {
    const row = await this.find(code, who)
    return {
      status: row.status,
      expiresAt: row.expiresAt.toISOString(),
      mark: row.mark,
      device: row.device,
      venue: { id: row.tenantId, name: row.venueName },
      venues: row.venues,
    }
  }

  /**
   * «Подключить». Гостя без карты в заведении заявки оформляем, как касса по коду карты: карта нужна,
   * чтобы касса начислила баллы за этот заказ.
   */
  async confirm(code: string, who: string): Promise<SiteLinkConfirmed> {
    const guestId = currentGuestId()
    const row = await this.find(code, who)
    this.assertWaiting(row.status)

    const membership = await this.membershipOf(row.tenantId, guestId)

    const done = await this.prisma.$queryRaw<{ device: SiteLinkDevice }[]>`
      SELECT * FROM site_link_confirm(${hashSecret(code)}::text, ${guestId}::text, ${membership.id}::text)
    `
    if (done[0] === undefined) {
      // Опоздал: вторая вкладка, второй сканер или срок вышел, пока гость входил.
      const again = await this.find(code, who)
      this.assertWaiting(again.status === 'WAITING' ? 'EXPIRED' : again.status)
    }

    // Корзина ещё поменяется (Кефир → ThaiNuki): касса второй кухни должна найти того же гостя.
    await enrollInSiteTenants(
      this.prisma,
      guestId,
      row.tenantIds.filter((id) => id !== row.tenantId),
    )

    await this.audit.write({
      action: 'SITE_LINK_CONFIRMED',
      actorType: 'GUEST',
      actorId: guestId,
      tenantId: row.tenantId,
      entityType: 'Membership',
      entityId: membership.id,
      newValue: { device: row.device, isNew: membership.isNew },
    })

    return {
      status: 'CONFIRMED',
      device: row.device,
      points: membership.points,
      venue: { id: row.tenantId, name: row.venueName },
      returnUrl: row.returnUrl ?? orderUrlFrom(row.ordering),
    }
  }

  /** «Это не я»: заявка гаснет, сайт предложит новый код. Опоздавший отказ — не ошибка: гасить уже нечего. */
  async decline(code: string, who: string): Promise<{ status: SiteLinkStatus }> {
    const row = await this.find(code, who)
    if (row.status !== 'WAITING') return { status: row.status }
    await this.prisma.$queryRaw`SELECT * FROM site_link_decline(${hashSecret(code)}::text)`
    return { status: 'DECLINED' }
  }

  /**
   * Куда вернуть гостя: сайт, с которого заказ, — если его адрес совпадает с адресом заказа одного из заведений
   * ключа (настройка «Заказать»). Чужой адрес — null, и вернём на адрес заведения заявки: открытым
   * перенаправлением ссылка BonusOK не станет.
   */
  private async returnOf(
    tenants: readonly SiteTenant[],
    returnTo: string | undefined,
  ): Promise<string | null> {
    const asked = OrderUrl.safeParse(returnTo ?? '')
    if (!asked.success) return null
    const origin = new URL(asked.data).origin
    for (const tenant of tenants) {
      const settings = await this.prisma.forTenant(tenant.tenantId, (tx) =>
        tx.tenant.findUnique({ where: { id: tenant.tenantId }, select: { settings: true } }),
      )
      const own = orderUrlFrom((settings?.settings as { ordering?: unknown } | null)?.ordering)
      if (own !== null && new URL(own).origin === origin) return asked.data
    }
    return null
  }

  private async find(code: string, who: string): Promise<PeekRow> {
    const rows = await this.prisma.$queryRaw<
      PeekRow[]
    >`SELECT * FROM site_link_peek(${hashSecret(code)}::text)`
    const row = rows[0]
    if (row === undefined) {
      if (!this.misses.take(who))
        throw new HttpException(RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS)
      throw new NotFoundException(NOT_FOUND)
    }
    return row
  }

  private assertWaiting(status: SiteLinkStatus): void {
    if (status === 'WAITING') return
    if (status === 'CONFIRMED') {
      throw new ConflictException({
        error: { code: 'ALREADY_LINKED', message: 'К заказу уже подключена карта' },
      })
    }
    throw new GoneException({ error: { code: 'LINK_EXPIRED', message: 'Код больше не работает' } })
  }

  private async membershipOf(
    tenantId: string,
    guestId: string,
  ): Promise<{ id: string; points: number; isNew: boolean }> {
    const attempt = (): Promise<{ id: string; points: number; isNew: boolean }> =>
      this.prisma.forTenant(tenantId, async (tx) => {
        const found = await tx.membership.findFirst({
          where: { tenantId, guestId },
          select: { id: true, pointsBalance: true },
        })
        if (found !== null) {
          const points = await pointsOf(tx, guestId, found.pointsBalance)
          return { id: found.id, points, isNew: false }
        }
        const made = await tx.membership.create({
          data: { tenantId, guestId, source: 'ORGANIC' },
          select: { id: true, pointsBalance: true },
        })
        // Новая карта в сети сразу видит общий остаток соседнего заведения.
        const points = await pointsOf(tx, guestId, made.pointsBalance)
        return { id: made.id, points, isNew: true }
      })
    try {
      return await attempt()
    } catch (error) {
      // Вторая вкладка успела оформить участие первой — теперь оно есть.
      if (!isUniqueViolation(error)) throw error
      return attempt()
    }
  }
}
