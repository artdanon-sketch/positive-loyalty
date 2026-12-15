import { Module } from '@nestjs/common'

import { PosWebhookController } from './pos-webhook.controller'
import { PosWebhookService } from './pos-webhook.service'
import { SiteOrderTicketController } from './site-order-ticket.controller'
import { SiteOrderTicketService } from './site-order-ticket.service'
import { WebhookOutboxService } from './webhook-outbox.service'
import { WebhookOutboxSweeper } from './webhook-outbox.sweeper'

/**
 * Интеграции с внешними системами. POSitive POS и сайты заведений
 * («Заказать» из приложения).
 *
 * `CoreModule` не импортируется: он `@Global`, и `PrismaService`
 * с `LedgerService` приезжают оттуда сами.
 */
@Module({
  controllers: [PosWebhookController, SiteOrderTicketController],
  providers: [
    PosWebhookService,
    SiteOrderTicketService,
    WebhookOutboxService,
    WebhookOutboxSweeper,
  ],
  exports: [PosWebhookService, WebhookOutboxService],
})
export class IntegrationsModule {}
