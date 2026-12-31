import { randomUUID } from 'node:crypto'

import { Injectable, Logger, UnauthorizedException } from '@nestjs/common'

import { hashSecret } from '../common/crypto/hash-secret'
import { TenantContext } from '../common/tenant/tenant-context'
import { PrismaService } from '../core/prisma.service'
import { siteKeyFrom } from '../integrations/site-key'

import { PosService } from './pos.service'
import { maskName, pickSiteTenant, type SiteTenant } from './site-card-code'
import { enrollInSiteTenants } from './site-enroll'

export interface SiteCardGuest {
  membershipId: string
  /** Имя не целиком (`maskName`). */
  name: string | null
  /** Баланс в минорных единицах, как везде. */
  points: number
  venue: { id: string; name: string }
}

/**
 * Сайт заведения меняет шесть цифр с карты гостя на участие — то же, что касса делает
 * `GET /pos/guest?code=` (31.12.2026, одно поле «Код BonusOK или UDS» на сайте).
 *
 * Путь тот же, что у кассы, — `PosService.findGuestByCardCode` под контекстом заведения
 * ключа: тот же счётчик промахов (30 за 10 минут на заведение и общий на API), то же
 * погашение кода, то же оформление участия и запись в AuditLog. Своего, параллельного,
 * правила перебора у сайта нет — иначе он стал бы обходом кассового.
 *
 * Отказ ключа — один 401 без причины, как у билета «Заказать».
 */
@Injectable()
export class SiteCardCodeService {
  private readonly logger = new Logger(SiteCardCodeService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly pos: PosService,
  ) {}

  async resolve(
    authorization: string | undefined,
    code: string,
    venue?: string,
  ): Promise<SiteCardGuest> {
    const key = siteKeyFrom(authorization)
    const tenants =
      key === null
        ? []
        : await this.prisma.$queryRaw<SiteTenant[]>`
            SELECT * FROM site_key_tenants(${hashSecret(key)}::text)
          `
    const tenant = pickSiteTenant(tenants, venue)
    if (tenant === null) {
      this.logger.warn('Код карты с сайта не принят: ключ не подошёл')
      throw new UnauthorizedException({
        error: { code: 'UNAUTHORIZED', message: 'Ключ сайта не принят' },
      })
    }

    // Отказы — те же, что у кассы: 404 «нет такого кода», 400 RATE_LIMITED.
    const guest = await TenantContext.run(
      {
        tenantId: tenant.tenantId,
        actorId: null,
        role: 'SITE',
        guestId: null,
        requestId: randomUUID(),
      },
      () => this.pos.findGuestByCardCode(code),
    )

    // Корзина ещё поменяется (Кефир → ThaiNuki): касса второй кухни должна найти того же гостя (site-enroll.ts).
    await enrollInSiteTenants(
      this.prisma,
      guest.guestId,
      tenants.map((t) => t.tenantId).filter((id) => id !== tenant.tenantId),
    )

    return {
      membershipId: guest.membershipId,
      name: maskName(guest.displayName),
      points: guest.points,
      venue: { id: tenant.tenantId, name: tenant.brandName },
    }
  }
}
