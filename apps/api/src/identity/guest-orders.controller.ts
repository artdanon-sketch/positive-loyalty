import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { GuestOrdersQuery } from '@positive/contracts'
import type { GuestOrders } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { GuestOrdersService } from './guest-orders.service'
import { GuestGuard } from './guest.guard'

/** Заказы гостя с сайтов заведений. docs/02, раздел 5.6.12. */
@ApiTags('guest')
@Controller('guest/orders')
@Public()
@UseGuards(GuestGuard)
export class GuestOrdersController {
  constructor(private readonly orders: GuestOrdersService) {}

  @Get()
  @ApiOperation({ summary: 'Мои заказы: статус, оплата, состав — свежие сверху' })
  @ApiOkResponse({ description: 'Страница заказов и признак «есть ещё»' })
  @ApiBadRequestResponse({ description: 'Неверные параметры страницы' })
  @ApiUnauthorizedResponse({ description: 'Нет сессии гостя' })
  async list(@Query() query: Record<string, unknown>): Promise<GuestOrders> {
    const parsed = GuestOrdersQuery.safeParse(query)
    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: parsed.error.issues[0]?.message ?? 'Некорректный запрос',
        },
      })
    }
    return this.orders.list(parsed.data)
  }
}
