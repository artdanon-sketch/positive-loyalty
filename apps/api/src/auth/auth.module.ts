import { Module } from '@nestjs/common'

import { CoreModule } from '../core/core.module'

import { AccountController } from './account.controller'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'
import { OwnerVenuesController } from './owner-venues.controller'
import { AdminTabletsController, TabletAuthController } from './tablets.controller'
import { TabletsService } from './tablets.service'

@Module({
  imports: [CoreModule],
  controllers: [
    AuthController,
    AccountController,
    OwnerVenuesController,
    AdminTabletsController,
    TabletAuthController,
  ],
  providers: [AuthService, TabletsService],
})
export class AuthModule {}
