import { Controller, Get, Query, UseGuards } from '@nestjs/common'
import { ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger'
import type { GuestVenueDirectory } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { GuestGuard } from './guest.guard'
import { GuestVenuesService } from './guest-venues.service'

/** Список заведений, в которые можно вступить из приложения. docs/02, раздел 2.4. */
@ApiTags('guest')
@Controller('guest/venues')
@Public()
@UseGuards(GuestGuard)
export class GuestVenuesController {
  constructor(private readonly venues: GuestVenuesService) {}

  @Get()
  @ApiOperation({
    summary: 'Заведения, включившие показ в приложении гостя',
    description:
      'Название, адрес, ставка входного статуса, приветственный подарок и «уже участник». ' +
      'Ни выручки, ни числа гостей. detail=1 добавляет адрес «Заказать» (orderUrl): без него — ' +
      'прежний ответ, строгая схема старых сборок этого поля не знает.',
  })
  @ApiOkResponse({ description: 'Список; пустой — ни одно заведение показ не включило' })
  @ApiUnauthorizedResponse({ description: 'Гость не вошёл' })
  async list(@Query('detail') detail?: string): Promise<GuestVenueDirectory> {
    return this.venues.list(detail === '1')
  }
}
