import { Injectable, Logger } from '@nestjs/common'
import webpush from 'web-push'

import { getEnv } from '../common/config/env'
import { PrismaService } from '../core/prisma.service'
import type { Prisma } from '../generated/prisma/client'

import { FcmService } from './fcm.service'

/**
 * Уведомления в приложении гостя: браузер — Web Push, APK — Firebase. docs/02, раздел 2.10.
 *
 * ЗАЧЕМ ЭТО ВООБЩЕ. Приложение на телефоне без уведомлений — закладка: гость
 * поставил карту и больше никогда её не откроет, потому что повода нет. До сих
 * пор написать можно было только тем, кто связал Telegram; остальные считались
 * недостижимыми и в предпросмотре рассылки шли в колонку «некуда слать».
 *
 * БЕЗ КЛЮЧЕЙ СЕРВИС МОЛЧИТ, а не падает: на сервере без VAPID_* всё остальное
 * обязано работать. Это ровно то же правило, что у Telegram-бота рядом.
 *
 * «ПОДПИСКИ БОЛЬШЕ НЕТ» — НЕ ОШИБКА. Служба доставки отвечает 404 или 410,
 * когда гость снёс приложение или запретил уведомления. Такую строку помечаем
 * `goneAt` и больше не трогаем: иначе каждая рассылка будет стучаться в мёртвые
 * адреса и копить «не доставлено» на пустом месте.
 */

export interface PushPayload {
  readonly title: string
  readonly body: string
  /** Куда ведёт нажатие на уведомление. Пусто — открыть карту. */
  readonly url?: string
}

/** Результат отправки: null — дошло, строка — причина отказа. */
export type PushOutcome = string | null

/**
 * Сколько ждём службу доставки. Адрес приходит от гостя: сервер, который принял соединение
 * и молчит, без срока остановил бы рассылки всех заведений до перезапуска.
 */
const DELIVERY_TIMEOUT_MS = 10_000

/** Слать некуда: гость уведомлений не включал. Повторять бессмысленно. */
export const NO_PUSH_DEVICE = 'Нет устройств с уведомлениями'

@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name)

  /** Ключи заданы — уведомления работают. Читается один раз на старте. */
  readonly enabled: boolean
  readonly publicKey: string

  constructor(
    private readonly prisma: PrismaService,
    private readonly fcm: FcmService,
  ) {
    const env = getEnv()

    this.enabled =
      env.vapidPublicKey !== '' && env.vapidPrivateKey !== '' && env.vapidSubject !== ''
    this.publicKey = this.enabled ? env.vapidPublicKey : ''

    if (this.enabled) {
      webpush.setVapidDetails(env.vapidSubject, env.vapidPublicKey, env.vapidPrivateKey)
    }
  }

  /** Есть хоть один способ доставить: браузеру или в APK. */
  get available(): boolean {
    return this.enabled || this.fcm.enabled
  }

  /**
   * У кого из этих гостей есть живое устройство. Только внутри контура заведения и только
   * о его участниках: самих подписок заведение не видит.
   */
  async reachable(tx: Prisma.TransactionClient, guestIds: readonly string[]): Promise<string[]> {
    if (!this.available || guestIds.length === 0) {
      return []
    }
    const rows = await tx.$queryRaw<Array<{ guestId: string }>>`
      SELECT "guestId" FROM guests_with_device(${[...guestIds]}::text[], ${this.enabled}::boolean, ${this.fcm.enabled}::boolean)
    `
    return rows.map((row) => row.guestId)
  }

  /**
   * Отправить уведомление на все живые устройства гостя.
   *
   * Возвращает null, если дошло хотя бы до одного: у человека может быть
   * телефон и планшет, и молчащий планшет не повод считать сообщение
   * недоставленным.
   */
  async sendToGuest(guestId: string, payload: PushPayload): Promise<PushOutcome> {
    if (!this.available) {
      return 'Уведомления не настроены'
    }

    // Под контуром гостя: в бою API ходит в базу ролью positive_app, и без контура
    // политика отдаёт пустой список — уведомления молча не уходили бы никому.
    const { subscriptions, devices } = await this.prisma.forGuest(guestId, async (tx) => ({
      subscriptions: this.enabled
        ? await tx.pushSubscription.findMany({
            where: { guestId, goneAt: null },
            select: { id: true, endpoint: true, p256dh: true, auth: true },
          })
        : [],
      devices: this.fcm.enabled
        ? await tx.pushDevice.findMany({
            where: { guestId, goneAt: null },
            select: { id: true, token: true },
          })
        : [],
    }))

    if (subscriptions.length === 0 && devices.length === 0) {
      return NO_PUSH_DEVICE
    }

    let delivered = 0
    let lastError = 'Не доставлено'

    for (const subscription of subscriptions) {
      const outcome = await this.deliver(guestId, subscription, payload)

      if (outcome === null) {
        delivered += 1
      } else {
        lastError = outcome
      }
    }

    for (const device of devices) {
      const outcome = await this.fcm.send(device.token, payload)

      if (outcome.ok) {
        delivered += 1
        continue
      }

      lastError = outcome.reason

      if (outcome.gone) {
        await this.prisma.forGuest(guestId, (tx) =>
          tx.pushDevice.updateMany({ where: { id: device.id }, data: { goneAt: new Date() } }),
        )
      }
    }

    return delivered > 0 ? null : lastError
  }

  private async deliver(
    guestId: string,
    subscription: { id: string; endpoint: string; p256dh: string; auth: string },
    payload: PushPayload,
  ): Promise<PushOutcome> {
    try {
      await withDeadline(
        webpush.sendNotification(
          {
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth },
          },
          JSON.stringify(payload),
          // Уведомление живёт сутки: сообщение «зайдите сегодня», пришедшее
          // через неделю, хуже неприсланного.
          { TTL: 24 * 60 * 60, timeout: DELIVERY_TIMEOUT_MS },
        ),
      )

      await this.prisma.forGuest(guestId, (tx) =>
        tx.pushSubscription.updateMany({
          where: { id: subscription.id },
          data: { lastSentAt: new Date() },
        }),
      )

      return null
    } catch (error) {
      const status = this.statusOf(error)

      if (status === 404 || status === 410) {
        await this.prisma.forGuest(guestId, (tx) =>
          tx.pushSubscription.updateMany({
            where: { id: subscription.id },
            data: { goneAt: new Date() },
          }),
        )

        return 'Подписка отозвана устройством'
      }

      this.logger.warn(
        `Уведомление не ушло: ${error instanceof Error ? error.message : String(error)}`,
      )

      return error instanceof Error ? error.message.slice(0, 200) : 'Не доставлено'
    }
  }

  /** У ошибки web-push статус лежит полем, а не в тексте. */
  private statusOf(error: unknown): number | null {
    if (typeof error !== 'object' || error === null || !('statusCode' in error)) {
      return null
    }

    const status = error.statusCode

    return typeof status === 'number' ? status : null
  }
}

/** Свой срок поверх `timeout` библиотеки: тот считает тишину, а не всю отправку. */
const withDeadline = async (work: Promise<unknown>): Promise<void> => {
  let timer: NodeJS.Timeout | undefined
  try {
    await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Служба доставки не ответила за 10 секунд'))
        }, DELIVERY_TIMEOUT_MS)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
