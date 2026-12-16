import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import type { GuestVenueDirectory, OrderTicketIssued } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { GuestGuard } from './guest.guard'
import { GuestVenuesService } from './guest-venues.service'
import { OrderTicketService } from './order-ticket.service'

/** Список заведений, в которые можно вступить из приложения. docs/02, раздел 2.4. */
@ApiTags('guest')
@Controller('guest/venues')
@Public()
@UseGuards(GuestGuard)
export class GuestVenuesController {
  constructor(
    private readonly venues: GuestVenuesService,
    private readonly tickets: OrderTicketService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Заведения, включившие показ в приложении гостя',
    description:
      'Название, адрес, ставка входного статуса, приветственный подарок и «уже участник». ' +
      'Ни выручки, ни числа гостей. detail=1 добавляет адрес «Заказать» (orderUrl): без него — ' +
      'прежний ответ, строгая схема старых сборок этого поля не знает. detail=2 сверх того — ' +
      'вид заведения (vertical): сборки с detail=1 его не знают.',
  })
  @ApiOkResponse({ description: 'Список; пустой — ни одно заведение показ не включило' })
  @ApiUnauthorizedResponse({ description: 'Гость не вошёл' })
  async list(@Query('detail') detail?: string): Promise<GuestVenueDirectory> {
    return this.venues.list(detail === '2' ? 2 : detail === '1' ? 1 : 0)
  }

  @Post(':venueId/order-ticket')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '«Заказать»: адрес сайта заведения с билетом гостя',
    description:
      'Одноразовый билет (120 с) во фрагменте адреса: #lt=<билет>. Сайт меняет его на имя ' +
      'и телефон гостя (POST /integrations/site/order-ticket/redeem). docs/02, раздел 5.6.11.',
  })
  @ApiOkResponse({ description: '{ url } — адрес сайта с #lt=<билет>' })
  @ApiBadRequestResponse({ description: 'venueId — не UUID' })
  @ApiNotFoundResponse({ description: 'Гость не участник заведения или у заведения нет сайта' })
  @ApiUnauthorizedResponse({ description: 'Гость не вошёл' })
  async orderTicket(@Param('venueId', ParseUUIDPipe) venueId: string): Promise<OrderTicketIssued> {
    return this.tickets.issue(venueId)
  }
}
