import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import type { DirectoryVenue, JoinVenueResult } from '@positive/contracts'

import { PrismaService } from '../core/prisma.service'
import type { Prisma } from '../generated/prisma/client'
import { isUniqueViolation } from '../core/random-code'
import { currentGuestId } from './current-guest'
import { GuestVenuesService } from './guest-venues.service'

/**
 * Вступить в заведение по ссылке источника: табличка на столе, Instagram.
 * docs/02, раздел 2.6 · docs/11, У7.
 *
 * ПЕРВОЕ КАСАНИЕ. Источник пишется только новому гостю заведения. Тот, кто уже
 * ходит сюда и отсканировал табличку, остаётся при своём источнике — иначе отчёт
 * приписал бы табличке постоянных гостей.
 *
 * Как и приглашение друга — тенантным контуром RLS: гостевой контур не даёт писать
 * участия. Заведение из адреса проверяет база: без действующего кода в этом
 * заведении ответа нет.
 *
 * БЕЗ КОДА — ИЗ СПИСКА ЗАВЕДЕНИЙ (docs/02, раздел 2.4). Пускаем только туда, где
 * заведение включило показ в списке и открыто: иначе любой гость вступал бы
 * в любое заведение по одному его идентификатору. Источник — `CATALOG`.
 * Приветственные баллы здесь не дарятся, как и по табличке: «при вступлении»
 * касса начисляет, когда находит гостя (`pos.service`, момент JOIN).
 *
 * ЛИМИТ ЧАСТОТЫ — как у кодов входа (guest-auth.service): счёт по базе, без Redis.
 * Считаются участия, которые гость завёл за окно. Повторное «вступить» из списка
 * в своё заведение отвечает сразу, до лимита; по ссылке — после него (участие
 * видно только в контуре заведения). Десяти заведений за десять минут
 * хватает живому человеку с запасом, а скрипт, обходящий всю сеть, упирается.
 */

export const JOIN_LIMIT = 10
export const JOIN_WINDOW_MIN = 10
const JOIN_WINDOW_MS = JOIN_WINDOW_MIN * 60_000

const RATE_LIMITED = {
  error: {
    code: 'RATE_LIMITED',
    message: 'Слишком много вступлений подряд. Подождите десять минут.',
  },
}

const VENUE_NOT_LISTED = {
  error: {
    code: 'VENUE_NOT_LISTED',
    message: 'Заведение не принимает гостей из приложения',
  },
}

const CHANNEL_NOT_FOUND = {
  error: {
    code: 'CHANNEL_NOT_FOUND',
    message: 'Ссылка не найдена или больше не действует',
  },
}

type Tx = Prisma.TransactionClient

/** Откуда гость пришёл: имя заведения для ответа и пометка участия. */
interface Origin {
  readonly brandName: string
  readonly source: 'ORGANIC' | 'CATALOG'
  readonly channelId: string | null
}

@Injectable()
export class GuestJoinService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly venues: GuestVenuesService,
  ) {}

  async join(tenantId: string, code: string | undefined): Promise<JoinVenueResult> {
    const guestId = currentGuestId()

    let resolve: (tx: Tx) => Promise<Origin>

    if (code === undefined) {
      const venue = await this.listed(guestId, tenantId)

      // Уже участник — ответ сразу: ни лимит, ни запись тут ни при чём.
      if (venue.joined) {
        return { tenantId, brandName: venue.brandName, joined: false }
      }

      const origin: Origin = { brandName: venue.brandName, source: 'CATALOG', channelId: null }
      resolve = () => Promise.resolve(origin)
    } else {
      resolve = (tx) => this.fromChannel(tx, tenantId, code)
    }

    await this.checkRate(guestId)

    try {
      return await this.attach(tenantId, guestId, resolve)
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error
      }

      // Вторая вкладка успела первой — теперь участие есть, и ответ «уже гость».
      return this.attach(tenantId, guestId, resolve)
    }
  }

  private async checkRate(guestId: string): Promise<void> {
    const since = new Date(Date.now() - JOIN_WINDOW_MS)
    const recent = await this.prisma.forGuest(guestId, async (tx) =>
      tx.membership.count({ where: { guestId, createdAt: { gt: since } } }),
    )

    if (recent >= JOIN_LIMIT) {
      throw new HttpException(RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS)
    }
  }

  private async attach(
    tenantId: string,
    guestId: string,
    resolve: (tx: Tx) => Promise<Origin>,
  ): Promise<JoinVenueResult> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const { brandName, source, channelId } = await resolve(tx)

      const existing = await tx.membership.findFirst({
        where: { tenantId, guestId },
        select: { id: true },
      })

      if (existing !== null) {
        return { tenantId, brandName, joined: false }
      }

      await tx.membership.create({
        data: { guestId, tenantId, source, channelId },
      })

      return { tenantId, brandName, joined: true }
    })
  }

  /** Ссылка источника: действующий код в этом заведении. */
  private async fromChannel(tx: Tx, tenantId: string, code: string): Promise<Origin> {
    const channel = await tx.acquisitionChannel.findFirst({
      where: { tenantId, code, isActive: true },
      select: { id: true, tenant: { select: { brandName: true } } },
    })

    if (channel === null) {
      throw new NotFoundException(CHANNEL_NOT_FOUND)
    }

    return { brandName: channel.tenant.brandName, source: 'ORGANIC', channelId: channel.id }
  }

  /**
   * Без кода — то же правило, что у списка (`GuestVenuesService.find`): функция базы
   * и тот же разбор настроек. Скрытое из списка заведение без кода не принимает.
   */
  private async listed(guestId: string, tenantId: string): Promise<DirectoryVenue> {
    const venue = await this.venues.find(guestId, tenantId)

    if (venue === null) {
      throw new NotFoundException(VENUE_NOT_LISTED)
    }

    return venue
  }
}
