import { Injectable, NotFoundException } from '@nestjs/common'
import type { JoinVenueResult } from '@positive/contracts'

import { PrismaService } from '../core/prisma.service'
import type { Prisma } from '../generated/prisma/client'
import { isUniqueViolation } from '../core/random-code'
import { currentGuestId } from './current-guest'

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
 */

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
  constructor(private readonly prisma: PrismaService) {}

  async join(tenantId: string, code: string | undefined): Promise<JoinVenueResult> {
    const guestId = currentGuestId()

    try {
      return await this.attach(tenantId, guestId, code)
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error
      }

      // Вторая вкладка успела первой — теперь участие есть, и ответ «уже гость».
      return this.attach(tenantId, guestId, code)
    }
  }

  private async attach(
    tenantId: string,
    guestId: string,
    code: string | undefined,
  ): Promise<JoinVenueResult> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const origin =
        code === undefined
          ? await this.fromList(tx, tenantId)
          : await this.fromChannel(tx, tenantId, code)

      const existing = await tx.membership.findFirst({
        where: { tenantId, guestId },
        select: { id: true },
      })

      if (existing !== null) {
        return { tenantId, brandName: origin.brandName, joined: false }
      }

      await tx.membership.create({
        data: { guestId, tenantId, source: origin.source, channelId: origin.channelId },
      })

      return { tenantId, brandName: origin.brandName, joined: true }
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
   * Список заведений: показ включён и заведение открыто. Иначе — как будто его нет.
   * Условие — то же, что у `guest_venue_directory()` (миграция 20261214120000):
   * правится в обоих местах, иначе кнопка «Вступить» разойдётся со списком.
   */
  private async fromList(tx: Tx, tenantId: string): Promise<Origin> {
    const tenant = await tx.tenant.findFirst({
      where: {
        id: tenantId,
        status: { in: ['TRIAL', 'ACTIVE'] },
        settings: { path: ['directory', 'listed'], equals: true },
      },
      select: { brandName: true },
    })

    if (tenant === null) {
      throw new NotFoundException(VENUE_NOT_LISTED)
    }

    return { brandName: tenant.brandName, source: 'CATALOG', channelId: null }
  }
}
