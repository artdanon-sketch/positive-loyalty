import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
  UnauthorizedException,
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
import { SwitchVenueInput } from '@positive/contracts'
import type { AuthTokens, OwnerVenue } from '@positive/contracts'

import { Roles } from '../common/tenant/roles.decorator'
import { TenantContext } from '../common/tenant/tenant-context'

import { requestMeta } from './auth.controller'
import { AuthService } from './auth.service'

/**
 * Переключатель заведений владельца сети (16.12.2026, «один вход — три заведения»).
 *
 * Отдельно от AuthController: тот публичный целиком, а здесь нужен вошедший
 * владелец. Менеджеру и кассиру — 403: у них заведение одно.
 */
@ApiTags('auth')
@Controller('auth/staff/venues')
@Roles('OWNER')
@ApiUnauthorizedResponse({ description: 'Нет действующего токена' })
@ApiForbiddenResponse({ description: 'Не владелец' })
export class OwnerVenuesController {
  constructor(private readonly authService: AuthService) {}

  @Get()
  @ApiOperation({ summary: 'Заведения владельца сети — для переключателя' })
  @ApiOkResponse({ description: 'Своё заведение и остальные того же владельца' })
  async list(): Promise<OwnerVenue[]> {
    const { tenantId, staffId } = currentOwner()
    return this.authService.ownerVenues(tenantId, staffId)
  }

  @Post('switch')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Перейти в другое своё заведение — новая сессия в нём' })
  @ApiOkResponse({ description: 'Токены выбранного заведения' })
  @ApiBadRequestResponse({ description: 'Тело не по схеме' })
  @ApiNotFoundResponse({ description: 'Заведения нет среди своих' })
  async switch(
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string | undefined,
  ): Promise<AuthTokens> {
    const parsed = SwitchVenueInput.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Некорректный запрос' },
      })
    }
    return this.authService.switchVenue(
      currentOwner(),
      parsed.data.tenantId,
      requestMeta(ip, userAgent),
    )
  }
}

/** Владелец — строка сотрудника. Токен без сотрудника сюда не подходит. */
const currentOwner = (): { tenantId: string; staffId: string } => {
  const { tenantId, actorId } = TenantContext.getOrThrow()
  if (actorId === null) {
    throw new UnauthorizedException({
      error: { code: 'UNAUTHORIZED', message: 'Нужен вход владельца' },
    })
  }
  return { tenantId, staffId: actorId }
}
