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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { SiteOrderInput } from '@positive/contracts'
import type { SiteOrderAccepted } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { SiteOrdersService } from './site-orders.service'

/**
 * Сайт заведения присылает заказ гостя. docs/02, раздел 5.6.12.
 *
 * Публичный в том же смысле, что обмен билета: без нашего токена, но с ключом сайта.
 */
@ApiTags('integrations')
@Controller('integrations/site/orders')
export class SiteOrdersController {
  constructor(private readonly orders: SiteOrdersService) {}

  @Post()
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Снимок заказа гостя: статус, оплата, состав',
    description: 'Повтор и опоздавший снимок безопасны: старше сохранённого не применяется.',
  })
  @ApiOkResponse({ description: 'Принято' })
  @ApiBadRequestResponse({ description: 'Тело не по схеме' })
  @ApiUnauthorizedResponse({ description: 'Ключ сайта не принят' })
  @ApiNotFoundResponse({ description: 'Гость не участник заведений этого сайта' })
  async accept(
    @Body() body: unknown,
    @Headers('authorization') authorization?: string,
  ): Promise<SiteOrderAccepted> {
    const parsed = SiteOrderInput.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Снимок заказа не по схеме',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }
    await this.orders.accept(authorization, parsed.data)
    return { ok: true }
  }
}
