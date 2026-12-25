import { Module } from '@nestjs/common'

import { CoreModule } from '../core/core.module'

import { AccountController } from './account.controller'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'
import { OwnerAppController, OwnerCodeController } from './owner-code.controller'
import { OwnerCodeService } from './owner-code.service'
import { OwnerVenuesController } from './owner-venues.controller'
import { AdminTabletsController, TabletAuthController } from './tablets.controller'
import { TabletsService } from './tablets.service'

@Module({
  imports: [CoreModule],
  controllers: [
    AuthController,
    AccountController,
    OwnerVenuesController,
    OwnerCodeController,
    OwnerAppController,
    AdminTabletsController,
    TabletAuthController,
  ],
  providers: [AuthService, TabletsService, OwnerCodeService],
})
export class AuthModule {}
