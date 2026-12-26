import { randomUUID } from 'node:crypto'

import { Injectable } from '@nestjs/common'
import type { PushSubscribeInput } from '@positive/contracts'

import { PrismaService } from '../core/prisma.service'

import { currentGuestId } from './current-guest'

/**
 * Подписки гостя на уведомления. docs/02, раздел 2.10.
 *
 * ГРАНИЦУ ДЕРЖИТ БАЗА: политика `guest_push` (миграция 20260918100000) отдаёт
 * гостю только его строки. Условия ниже — чтобы запрос читался, а не чтобы
 * удержать границу.
 *
 * ПОВТОРНАЯ ПОДПИСКА — ЭТО ОБНОВЛЕНИЕ. Браузер выдаёт тот же адрес, пока гость
 * не снёс приложение; заводить вторую строку значило бы слать ему два одинаковых
 * уведомления. Заодно снимается пометка «подписки больше нет»: гость вернулся.
 */
@Injectable()
export class GuestPushService {
  constructor(private readonly prisma: PrismaService) {}

  async subscribe(input: PushSubscribeInput): Promise<void> {
    const guestId = currentGuestId()

    await this.prisma.forGuest(guestId, async (tx) => {
      await tx.pushSubscription.upsert({
        where: { endpoint: input.endpoint },
        create: {
          guestId,
          endpoint: input.endpoint,
          p256dh: input.keys.p256dh,
          auth: input.keys.auth,
        },
        update: {
          guestId,
          p256dh: input.keys.p256dh,
          auth: input.keys.auth,
          goneAt: null,
        },
      })
    })
  }

  /**
   * Отписать устройство.
   *
   * Неизвестный адрес — тоже успех: гость просил тишины и получил её, а отказ
   * в этом месте заставил бы приложение показывать ошибку на действие, которое
   * уже случилось.
   *
   * СТРОКА ОСТАЁТСЯ, АДРЕС ОСВОБОЖДАЕТСЯ — так же, как при слиянии карт. Удалять роль
   * приложения не может, а погашенная строка с адресом заперла бы устройство: следующий
   * гость этого телефона её не видит и подписаться бы не смог.
   */
  async unsubscribe(endpoint: string): Promise<void> {
    const guestId = currentGuestId()

    await this.prisma.forGuest(guestId, async (tx) => {
      const mine = await tx.pushSubscription.findFirst({
        where: { endpoint, guestId },
        select: { id: true },
      })
      if (mine !== null) {
        await tx.pushSubscription.updateMany({
          where: { id: mine.id },
          data: { endpoint: `off:${mine.id}`, goneAt: new Date() },
        })
      }
    })
  }

  /** Телефон с APK — за вошедшим гостем; у прежнего гостя этого телефона он снимается. */
  async bindDevice(token: string): Promise<void> {
    await this.prisma.forGuest(currentGuestId(), async (tx) => {
      await tx.$executeRaw`SELECT bind_push_device(${randomUUID()}::text, ${token}::text)`
    })
  }

  /** Гость вышел или выключил уведомления. Чужой или неизвестный токен — тоже успех. */
  async unbindDevice(token: string): Promise<void> {
    const guestId = currentGuestId()

    await this.prisma.forGuest(guestId, async (tx) => {
      await tx.pushDevice.updateMany({
        where: { token, guestId, goneAt: null },
        data: { goneAt: new Date() },
      })
    })
  }
}
