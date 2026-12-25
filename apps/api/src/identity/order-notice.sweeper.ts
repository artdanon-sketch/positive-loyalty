import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'

import { getEnv } from '../common/config/env'

import { OfferNoticeService } from './offer-notice.service'
import { OrderNoticeService } from './order-notice.service'
import { PointsNoticeService } from './points-notice.service'

/**
 * Гоняет отправку личных сообщений гостям: новости о заказах, спецпредложения, баллы и
 * подарки. Устроен как WebhookOutboxSweeper: живёт в API,
 * в тестах молчит, сам на себя не накладывается.
 */
const SWEEP_INTERVAL_MS = 3_000

@Injectable()
export class OrderNoticeSweeper implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrderNoticeSweeper.name)
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly notices: OrderNoticeService,
    private readonly offers: OfferNoticeService,
    private readonly points: PointsNoticeService,
  ) {}

  onModuleInit(): void {
    if (getEnv().nodeEnv === 'test') {
      return
    }
    this.timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS)
    this.timer.unref()
  }

  onModuleDestroy(): void {
    if (this.timer !== null) {
      clearInterval(this.timer)
    }
  }

  private async sweep(): Promise<void> {
    if (this.running) {
      return
    }
    this.running = true
    try {
      // Очереди не зависят друг от друга: упавшая одна не должна остановить остальные.
      for (const result of await Promise.allSettled([
        this.notices.tick(),
        this.offers.tick(),
        this.points.tick(),
      ])) {
        if (result.status === 'rejected') {
          this.logger.warn(`Проход сообщений гостям не удался: ${String(result.reason)}`)
        }
      }
    } finally {
      this.running = false
    }
  }
}
