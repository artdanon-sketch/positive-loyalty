import { BadRequestException, Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import { NetworkGuestCardQuery, NetworkGuestsQuery, OverviewQuery } from '@positive/contracts'
import type { NetworkGuestCard, NetworkGuestsList, Overview } from '@positive/contracts'

import { currentOwner } from '../auth/current-owner'
import { Roles } from '../common/tenant/roles.decorator'

import { NetworkGuestsService } from './network-guests.service'
import { OverviewService } from './overview.service'

const parse = <T>(
  schema: { safeParse: (raw: unknown) => { success: true; data: T } | { success: false } },
  raw: unknown,
): T => {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    throw new BadRequestException({
      error: { code: 'VALIDATION_FAILED', message: 'Некорректный запрос' },
    })
  }
  return parsed.data
}

/** Статистика открытого заведения. docs/02, раздел 5.1.3. */
@ApiTags('admin')
@Controller('admin/overview')
@Roles('MANAGER', 'OWNER')
export class OverviewController {
  constructor(private readonly overview: OverviewService) {}

  @Get()
  @ApiOperation({ summary: 'Первый экран: гости, покупки по картам, баллы, события' })
  @ApiOkResponse({ description: 'Сегодня, 7 или 30 дней по часам заведения' })
  @ApiBadRequestResponse({ description: 'Неизвестный период' })
  @ApiForbiddenResponse({ description: 'Кассиру не показывается' })
  async venue(@Query() query: unknown): Promise<Overview> {
    return this.overview.venue(parse(OverviewQuery, query).period)
  }
}

/**
 * Вся сеть владельца — только чтение. docs/02, разделы 5.1.3 и 5.2.10.
 */
@ApiTags('admin')
@Controller('admin/network')
@Roles('OWNER')
@ApiForbiddenResponse({
  description: 'Не владелец; OWNER_NETWORK_REQUIRED — вход паролем, доступ отозван или истёк',
})
export class OwnerNetworkController {
  constructor(
    private readonly overview: OverviewService,
    private readonly networkGuests: NetworkGuestsService,
  ) {}

  @Get('overview')
  @ApiOperation({ summary: 'Все заведения вместе и каждое отдельно; гость — один раз' })
  @ApiOkResponse({ description: 'Та же форма, что у одного заведения' })
  async all(@Query() query: unknown): Promise<Overview> {
    return this.overview.network(currentOwner(), parse(OverviewQuery, query).period)
  }

  @Get('guests')
  @ApiOperation({ summary: 'Гости всех заведений одним списком' })
  @ApiOkResponse({ description: 'Новые визиты сверху; счётчики по заведениям' })
  @ApiNotFoundResponse({ description: 'Заведение фильтра не своё' })
  async guests(@Query() query: unknown): Promise<NetworkGuestsList> {
    return this.networkGuests.list(currentOwner(), parse(NetworkGuestsQuery, query))
  }

  @Get('guests/:guestId')
  @ApiOperation({ summary: 'Гость во всех заведениях: где, когда, сколько' })
  @ApiOkResponse({ description: 'Состав — только у заказов с сайта' })
  @ApiNotFoundResponse({ description: 'Ни в одном своём заведении такого гостя нет' })
  async guest(
    @Param('guestId', ParseUUIDPipe) guestId: string,
    @Query() query: unknown,
  ): Promise<NetworkGuestCard> {
    return this.networkGuests.card(
      currentOwner(),
      guestId,
      parse(NetworkGuestCardQuery, query).locale,
    )
  }
}
