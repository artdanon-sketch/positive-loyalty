import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'

import { getEnv } from '../common/config/env'

import { OrderNoticeService } from './order-notice.service'

/**
 * Гоняет отправку новостей о заказах. Устроен как WebhookOutboxSweeper: живёт в API,
 * в тестах молчит, сам на себя не накладывается.
 */
const SWEEP_INTERVAL_MS = 3_000

@Injectable()
export class OrderNoticeSweeper implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrderNoticeSweeper.name)
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(private readonly notices: OrderNoticeService) {}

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
      await this.notices.tick()
    } catch (error) {
      this.logger.warn(
        `Проход новостей о заказах не удался: ${error instanceof Error ? error.message : String(error)}`,
      )
    } finally {
      this.running = false
    }
  }
}
