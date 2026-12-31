import { Module } from '@nestjs/common'

import { IdentityModule } from '../identity/identity.module'

import { PosWebhookController } from './pos-webhook.controller'
import { PosWebhookService } from './pos-webhook.service'
import { SiteOrdersController } from './site-orders.controller'
import { SiteOrdersService } from './site-orders.service'
import { SiteLinkController } from './site-link.controller'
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
  imports: [IdentityModule],
  controllers: [
    PosWebhookController,
    SiteOrderTicketController,
    SiteOrdersController,
    SiteLinkController,
  ],
  providers: [
    PosWebhookService,
    SiteOrderTicketService,
    SiteOrdersService,
    WebhookOutboxService,
    WebhookOutboxSweeper,
  ],
  exports: [PosWebhookService, WebhookOutboxService],
})
export class IntegrationsModule {}
