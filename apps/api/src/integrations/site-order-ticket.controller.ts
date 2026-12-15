import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { RedeemOrderTicketInput } from '@positive/contracts'
import type { RedeemedOrderTicket } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { SiteOrderTicketService } from './site-order-ticket.service'

/**
 * Сайт заведения меняет билет «Заказать» на гостя. docs/02, раздел 5.6.11.
 *
 * ПУБЛИЧНЫЙ — в том смысле, что без нашего токена: сайт доказывает себя своим
 * ключом (`Authorization: Bearer plsk_…`, выдаёт `pnpm site:key`). Зовёт его
 * сервер сайта (edge-функция), не браузер гостя: ключ в браузер не попадает.
 */
@ApiTags('integrations')
@Controller('integrations/site/order-ticket')
export class SiteOrderTicketController {
  constructor(private readonly tickets: SiteOrderTicketService) {}

  @Post('redeem')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Обменять билет «Заказать» на имя и телефон гостя',
    description: 'Билет одноразовый, живёт 120 с, только для заведений этого ключа.',
  })
  @ApiOkResponse({ description: 'Гость: membershipId, имя, телефон, язык, заведение' })
  @ApiBadRequestResponse({ description: 'Тело не { ticket }' })
  @ApiUnauthorizedResponse({
    description: 'Любой отказ: ключ, билет, срок, повтор, чужое заведение — без причины',
  })
  async redeem(
    @Body() body: unknown,
    @Headers('authorization') authorization?: string,
  ): Promise<RedeemedOrderTicket> {
    const parsed = RedeemOrderTicketInput.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Ожидается { "ticket": "…" }' },
      })
    }
    return this.tickets.redeem(authorization, parsed.data.ticket)
  }
}
