import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'

import { getEnv } from '../common/config/env'
import { SurveyBackgroundService } from '../surveys/survey-background.service'

import { SurveySendService } from './survey-send.service'

const SWEEP_INTERVAL_MS = 30_000

/** Расписание опросов. Живёт в API, как и у рассылок (broadcast.sweeper.ts). */
@Injectable()
export class SurveySweeper implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SurveySweeper.name)
  private timer: NodeJS.Timeout | null = null
  private current: Promise<void> | null = null

  constructor(
    private readonly surveys: SurveyBackgroundService,
    private readonly sender: SurveySendService,
  ) {}

  onModuleInit(): void {
    // В тестах молчит: проход, идущий сам по себе, роняет соседний тест.
    if (getEnv().nodeEnv === 'test') {
      return
    }
    this.timer = setInterval(() => {
      // Проход не накладывается сам на себя.
      this.current ??= this.run().finally(() => {
        this.current = null
      })
    }, SWEEP_INTERVAL_MS)
    this.timer.unref()
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer !== null) {
      clearInterval(this.timer)
    }
    // Начатое сообщение досылаем, следующее не берём.
    this.sender.stop()
    await this.current
  }

  private async run(): Promise<void> {
    try {
      await this.surveys.tick()
      await this.sender.tick()
    } catch (error) {
      this.logger.warn(
        `Проход опросов не удался: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
}
