import { Module } from '@nestjs/common'

import { CoreModule } from '../core/core.module'
import { IdentityModule } from '../identity/identity.module'

import { PosAppService } from './pos-app.service'
import { PosDishesService } from './pos-dishes.service'
import { PosGrantsService } from './pos-grants.service'
import { PosPartnersController } from './pos-partners.controller'
import { PosPartnersService } from './pos-partners.service'
import { PosPromoRecipientsController } from './pos-promo-recipients.controller'
import { PosQueueController } from './pos-queue.controller'
import { PosQueueService } from './pos-queue.service'
import { PosController } from './pos.controller'
import { PosService } from './pos.service'
import { SiteCardCodeController } from './site-card-code.controller'
import { SiteCardCodeService } from './site-card-code.service'
import { PosVisitCardController } from './pos-visit-card.controller'

@Module({
  imports: [CoreModule, IdentityModule],
  controllers: [
    PosController,
    PosQueueController,
    PosPartnersController,
    PosPromoRecipientsController,
    PosVisitCardController,
    SiteCardCodeController,
  ],
  providers: [
    PosService,
    PosQueueService,
    PosAppService,
    PosDishesService,
    PosGrantsService,
    PosPartnersService,
    SiteCardCodeService,
  ],
})
export class PosModule {}
