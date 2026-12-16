import { Module } from '@nestjs/common'

import { CoreModule } from '../core/core.module'
import { IdentityModule } from '../identity/identity.module'

import { PosAppService } from './pos-app.service'
import { PosGrantsService } from './pos-grants.service'
import { PosPartnersController } from './pos-partners.controller'
import { PosPartnersService } from './pos-partners.service'
import { PosQueueController } from './pos-queue.controller'
import { PosQueueService } from './pos-queue.service'
import { PosController } from './pos.controller'
import { PosService } from './pos.service'

@Module({
  imports: [CoreModule, IdentityModule],
  controllers: [PosController, PosQueueController, PosPartnersController],
  providers: [PosService, PosQueueService, PosAppService, PosGrantsService, PosPartnersService],
})
export class PosModule {}
