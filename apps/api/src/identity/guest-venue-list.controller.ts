import { Controller, Get, UseGuards } from '@nestjs/common'
import { ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger'
import type { VenueList } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { GuestVenueListService } from './guest-venue-list.service'
import { GuestGuard } from './guest.guard'

/** Вкладка «Заведения». docs/02, раздел 2.18. */
@ApiTags('guest')
@Controller('guest/venue-list')
@Public()
@UseGuards(GuestGuard)
@ApiUnauthorizedResponse({ description: 'Гость не вошёл' })
export class GuestVenueListController {
  constructor(private readonly venues: GuestVenueListService) {}

  @Get()
  @ApiOperation({ summary: 'Заведения: вывеска, категория, точка, рейтинг, баллы, акция' })
  @ApiOkResponse({ description: 'Только включившие показ; акция — действующая прямо сейчас' })
  async list(): Promise<VenueList> {
    return this.venues.list()
  }
}
