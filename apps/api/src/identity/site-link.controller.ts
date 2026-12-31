import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiGoneResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { SiteLinkCode, SiteLinkCodeInput } from '@positive/contracts'
import type { SiteLinkConfirmed, SiteLinkPeek, SiteLinkStatus } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { GuestGuard } from './guest.guard'
import { SiteLinkService } from './site-link.service'

const badCode = (): BadRequestException =>
  new BadRequestException({
    error: { code: 'VALIDATION_FAILED', message: 'Код привязки — 22 знака' },
  })

/**
 * Гость подключает карту к заказу на сайте: QR или кнопка «Открыть BonusOK» → `/l/<код>`.
 * docs/02, раздел 5.6.13. Сайт со своей стороны — `integrations/site/link`.
 */
@ApiTags('guest')
@Controller('guest/site-link')
@Public()
export class GuestSiteLinkController {
  constructor(private readonly links: SiteLinkService) {}

  @Get(':code')
  @ApiOperation({
    summary: 'Заявка по коду из QR — без входа',
    description: 'Заведения, знак сверки, срок и с чего оформляют (pc/phone). Ни гостя, ни заказа.',
  })
  @ApiOkResponse({ description: 'status, expiresAt, mark, device, venue, venues' })
  @ApiBadRequestResponse({ description: 'Код не той формы' })
  @ApiNotFoundResponse({ description: 'Кода нет' })
  @ApiTooManyRequestsResponse({ description: 'Слишком много несуществующих кодов с этого адреса' })
  async peek(@Param('code') code: string, @Ip() ip: string): Promise<SiteLinkPeek> {
    if (!SiteLinkCode.safeParse(code).success) throw badCode()
    return this.links.peek(code, ip)
  }

  @Post('confirm')
  @UseGuards(GuestGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '«Подключить»: карта вошедшего гостя — к заказу на сайте',
    description: 'Один раз на заявку и в срок. Нет карты в заведении заявки — оформляется.',
  })
  @ApiOkResponse({ description: 'device, баланс, заведение, returnUrl — сайт заведения' })
  @ApiUnauthorizedResponse({ description: 'Гость не вошёл' })
  @ApiNotFoundResponse({ description: 'Кода нет' })
  @ApiConflictResponse({ description: 'ALREADY_LINKED — к заказу уже подключена карта' })
  @ApiGoneResponse({ description: 'LINK_EXPIRED — срок вышел или заявку отклонили' })
  async confirm(@Body() body: unknown, @Ip() ip: string): Promise<SiteLinkConfirmed> {
    const parsed = SiteLinkCodeInput.safeParse(body)
    if (!parsed.success) throw badCode()
    return this.links.confirm(parsed.data.code, ip)
  }

  @Post('decline')
  @UseGuards(GuestGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '«Это не я»: заявка гаснет, сайт предложит новый код' })
  @ApiOkResponse({ description: '{ status }' })
  @ApiUnauthorizedResponse({ description: 'Гость не вошёл' })
  @ApiNotFoundResponse({ description: 'Кода нет' })
  async decline(@Body() body: unknown, @Ip() ip: string): Promise<{ status: SiteLinkStatus }> {
    const parsed = SiteLinkCodeInput.safeParse(body)
    if (!parsed.success) throw badCode()
    return this.links.decline(parsed.data.code, ip)
  }
}
