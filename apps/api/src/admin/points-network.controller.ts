import { BadRequestException, Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import { EnablePointsNetworkInput, PointsNetworkReportQuery } from '@positive/contracts'
import type {
  DisablePointsNetworkResult,
  PointsNetworkReport,
  PointsNetworkState,
} from '@positive/contracts'

import { Roles } from '../common/tenant/roles.decorator'
import { PointsNetworkService } from './points-network.service'

const validationFailed = (
  issues: ReadonlyArray<{ readonly message: string; readonly path: readonly PropertyKey[] }>,
): BadRequestException =>
  new BadRequestException({
    error: {
      code: 'VALIDATION_FAILED',
      message: issues[0]?.message ?? 'Некорректный запрос',
      details: { fields: issues.map((issue) => issue.path.join('.')) },
    },
  })

/**
 * «Баллы: каждое заведение отдельно / единая сеть». docs/02, раздел 5.21.
 *
 * Смотреть состояние и отчёт — владелец и менеджер. Включать и выключать — владелец,
 * вошедший из POSik (проверяет сервис и функции базы).
 */
@ApiTags('admin')
@Controller('admin/points-network')
@Roles('MANAGER', 'OWNER')
export class PointsNetworkController {
  constructor(private readonly network: PointsNetworkService) {}

  @Get()
  @ApiOperation({
    summary: 'Единая сеть баллов: включена ли, какие заведения, что будет при выключении',
  })
  @ApiOkResponse({ description: 'Состояние сети этого заведения' })
  async state(): Promise<PointsNetworkState> {
    return this.network.state()
  }

  @Post('enable')
  @Roles('OWNER')
  @HttpCode(200)
  @ApiOperation({ summary: 'Включить единую сеть: один баланс гостя на все выбранные заведения' })
  @ApiOkResponse({ description: 'Сеть включена; правила баллов — из открытого заведения' })
  @ApiBadRequestResponse({ description: 'Меньше двух заведений или неверный список' })
  @ApiForbiddenResponse({ description: 'POINTS_NETWORK_OWNER_ONLY / POINTS_NETWORK_FOREIGN_VENUE' })
  @ApiConflictResponse({ description: 'POINTS_NETWORK_ALREADY — заведение уже в сети' })
  async enable(@Body() body: unknown): Promise<PointsNetworkState> {
    const parsed = EnablePointsNetworkInput.safeParse(body)
    if (!parsed.success) {
      throw validationFailed(parsed.error.issues)
    }
    return this.network.enable(parsed.data)
  }

  @Post('disable')
  @Roles('OWNER')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Выключить единую сеть: баланс гостя — в заведение, где он был последним',
  })
  @ApiOkResponse({ description: 'Сколько заведений, гостей и баллов разнесено' })
  @ApiForbiddenResponse({ description: 'POINTS_NETWORK_OWNER_ONLY / POINTS_NETWORK_FOREIGN_VENUE' })
  async disable(): Promise<DisablePointsNetworkResult> {
    return this.network.disable()
  }

  @Get('report')
  @ApiOperation({ summary: 'Накопил здесь — потратил там: баллы по заведениям сети, без денег' })
  @ApiOkResponse({ description: 'По строке на заведение сети; пусто — сеть выключена' })
  @ApiBadRequestResponse({ description: 'Неверный период' })
  async report(@Query() query: Record<string, unknown>): Promise<PointsNetworkReport> {
    const parsed = PointsNetworkReportQuery.safeParse(query)
    if (!parsed.success) {
      throw validationFailed(parsed.error.issues)
    }
    return this.network.report(parsed.data)
  }
}
