import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common'
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import type { VenueFriends, VenuePage } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { GuestVenuePageService } from './guest-venue-page.service'
import { GuestGuard } from './guest.guard'

/** Страница заведения для его гостя. docs/02, разделы 2.5 и 2.16. */
@ApiTags('guest')
@Controller('guest/venues/:tenantId')
@Public()
@UseGuards(GuestGuard)
@ApiUnauthorizedResponse({ description: 'Гость не вошёл' })
@ApiNotFoundResponse({ description: 'Гость не участник этого заведения' })
export class GuestVenuePageController {
  constructor(private readonly pages: GuestVenuePageService) {}

  @Get('page')
  @ApiOperation({ summary: 'Вывеска, рейтинг, ставки гостя и лестница статусов' })
  @ApiOkResponse({ description: 'Отзывов нет — rating: null; статусов нет — tiers: []' })
  async page(@Param('tenantId', ParseUUIDPipe) tenantId: string): Promise<VenuePage> {
    return this.pages.page(tenantId)
  }

  @Get('friends')
  @ApiOperation({ summary: 'Выгода от приглашения и сколько принёс каждый круг друзей' })
  @ApiOkResponse({ description: 'circles — только круги с настроенным процентом' })
  async friends(@Param('tenantId', ParseUUIDPipe) tenantId: string): Promise<VenueFriends> {
    return this.pages.friends(tenantId)
  }
}
