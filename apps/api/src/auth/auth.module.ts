import { Module } from '@nestjs/common'

import { CoreModule } from '../core/core.module'

import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'
import { OwnerVenuesController } from './owner-venues.controller'

@Module({
  imports: [CoreModule],
  controllers: [AuthController, OwnerVenuesController],
  providers: [AuthService],
})
export class AuthModule {}
