import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import {
  CreateTabletInput,
  PairTabletInput,
  TabletLoginInput,
  TabletRosterInput,
} from '@positive/contracts'
import type {
  AuthTokens,
  CreateTabletResult,
  PairTabletResult,
  TabletRoster,
  TillTablet,
} from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'
import { Roles } from '../common/tenant/roles.decorator'

import { requestMeta } from './auth.controller'
import { AuthService } from './auth.service'
import { TabletsService } from './tablets.service'

/** Планшеты заведения — владелец подключает и отключает. docs/02, раздел 1.2.1. */
@ApiTags('admin')
@Controller('admin/tablets')
@Roles('OWNER')
@ApiForbiddenResponse({ description: 'Не владелец' })
export class AdminTabletsController {
  constructor(private readonly tablets: TabletsService) {}

  @Get()
  @ApiOperation({ summary: 'Подключённые планшеты программы кассира' })
  @ApiOkResponse({ description: 'Только действующие; ключи и коды не отдаются' })
  async list(): Promise<TillTablet[]> {
    return this.tablets.list()
  }

  @Post()
  @ApiOperation({
    summary: 'Одноразовый код подключения планшета',
    description: 'Живёт десять минут, срабатывает один раз. Показывается только в этом ответе.',
  })
  @ApiBadRequestResponse({ description: 'Нет названия' })
  async create(@Body() body: unknown): Promise<CreateTabletResult> {
    const parsed = CreateTabletInput.safeParse(body)

    if (!parsed.success) {
      throw invalid('Назовите планшет: например, «Планшет у стойки»')
    }

    return this.tablets.create(parsed.data)
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Отключить планшет — доступ пропадает сразу' })
  @ApiNotFoundResponse({ description: 'Нет в этом заведении или уже отключён' })
  async revoke(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.tablets.revoke(id)
  }
}

/** Планшет до входа кассира: токена ещё нет, поэтому маршруты публичные. */
@ApiTags('auth')
@Controller('auth/tablet')
@Public()
export class TabletAuthController {
  constructor(
    private readonly tablets: TabletsService,
    private readonly authService: AuthService,
  ) {}

  @Post('pair')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Обменять одноразовый код на ключ планшета' })
  @ApiBadRequestResponse({ description: 'TABLET_CODE_INVALID — неверен, использован или истёк' })
  async pair(
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string | undefined,
  ): Promise<PairTabletResult> {
    const parsed = PairTabletInput.safeParse(body)

    if (!parsed.success) {
      throw invalid(parsed.error.issues[0]?.message ?? 'Некорректный запрос')
    }

    return this.tablets.pair(parsed.data.code, requestMeta(ip, userAgent))
  }

  // POST, а не GET: ключ планшета не должен попадать в адрес и журналы запросов.
  @Post('staff')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Кто может войти с этого планшета' })
  @ApiUnauthorizedResponse({ description: 'TABLET_REVOKED — планшет отключён' })
  async roster(@Body() body: unknown): Promise<TabletRoster> {
    const parsed = TabletRosterInput.safeParse(body)

    if (!parsed.success) {
      throw invalid('Некорректный запрос')
    }

    return this.tablets.roster(parsed.data.tabletKey)
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Вход кассира: имя из списка и PIN' })
  @ApiUnauthorizedResponse({
    description: 'TABLET_REVOKED — планшет отключён; PIN_INVALID — PIN не подошёл или вход заперт',
  })
  async login(@Body() body: unknown): Promise<AuthTokens> {
    const parsed = TabletLoginInput.safeParse(body)

    if (!parsed.success) {
      // Значения не называем: в теле PIN.
      throw invalid('Некорректный запрос')
    }

    return this.authService.tabletLogin(parsed.data)
  }
}

const invalid = (message: string): BadRequestException =>
  new BadRequestException({ error: { code: 'VALIDATION_FAILED', message } })
