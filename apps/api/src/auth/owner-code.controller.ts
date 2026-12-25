import {
  BadRequestException,
  Body,
  Controller,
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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { ClaimOwnerCodeInput, OwnerCodeDecision, RedeemOwnerCodeInput } from '@positive/contracts'
import type {
  OwnerCodeClaimed,
  OwnerCodeCreated,
  OwnerCodeRedeemed,
  OwnerCodeState,
} from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'
import { Roles } from '../common/tenant/roles.decorator'

import { requestMeta } from './auth.controller'
import { AuthService } from './auth.service'
import { currentOwner } from './current-owner'

const invalid = (): BadRequestException =>
  new BadRequestException({
    error: { code: 'VALIDATION_FAILED', message: 'Некорректный запрос' },
  })

/**
 * Страница, открытая из POSik: показать код и подтвердить телефон. docs/02, раздел 1.4.5.
 */
@ApiTags('auth')
@Controller('auth/staff/owner-codes')
@Roles('OWNER')
@ApiUnauthorizedResponse({ description: 'Нет действующего токена' })
@ApiForbiddenResponse({
  description: 'Не владелец; OWNER_NETWORK_REQUIRED — вход паролем или доступ отозван',
})
export class OwnerCodeController {
  constructor(private readonly authService: AuthService) {}

  @Post()
  @ApiOperation({ summary: 'Код для приложения «Владелец»: две минуты, один раз' })
  @ApiCreatedResponse({ description: 'Код. Прежний код этого владельца перестал действовать' })
  async create(): Promise<OwnerCodeCreated> {
    return this.authService.createOwnerCode(currentOwner())
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ввели ли код и на каком устройстве' })
  @ApiOkResponse({ description: 'CLOSED — истёк, отклонён, заменён или чужой' })
  async state(@Param('id', ParseUUIDPipe) id: string): Promise<OwnerCodeState> {
    return this.authService.ownerCodeState(currentOwner(), id)
  }

  @Post(':id/decision')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '«Это мой телефон» или «Не мой»' })
  @ApiOkResponse({ description: 'Новое состояние кода' })
  @ApiBadRequestResponse({ description: 'OWNER_CODE_INVALID — код ещё не ввели или он закрыт' })
  async decide(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string | undefined,
  ): Promise<OwnerCodeState> {
    const parsed = OwnerCodeDecision.safeParse(body)
    if (!parsed.success) {
      throw invalid()
    }
    return this.authService.decideOwnerCode(
      currentOwner(),
      id,
      parsed.data.allow,
      requestMeta(ip, userAgent),
    )
  }
}

/** Приложение «Владелец»: ввести код и забрать вход. Токена ещё нет — маршруты публичны. */
@ApiTags('auth')
@Controller('auth/owner-app')
@Public()
@ApiBadRequestResponse({
  description: 'OWNER_CODE_INVALID — код неверен, использован, отклонён или истёк',
})
export class OwnerAppController {
  constructor(private readonly authService: AuthService) {}

  @Post('claim')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ввести код из POSik. Вход — после подтверждения телефона' })
  @ApiOkResponse({ description: 'Ключ, с которым приложение ждёт подтверждения' })
  @ApiTooManyRequestsResponse({ description: 'RATE_LIMITED — много неверных кодов' })
  claim(
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string | undefined,
  ): OwnerCodeClaimed {
    const parsed = ClaimOwnerCodeInput.safeParse(body)
    if (!parsed.success) {
      throw invalid()
    }
    return this.authService.claimOwnerCode(parsed.data.code, requestMeta(ip, userAgent))
  }

  @Post('redeem')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Забрать вход после подтверждения' })
  @ApiOkResponse({ description: 'tokens: null — ещё не подтвердили' })
  @ApiForbiddenResponse({ description: 'OWNER_NETWORK_REQUIRED — доступ успели отозвать' })
  async redeem(
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string | undefined,
  ): Promise<OwnerCodeRedeemed> {
    const parsed = RedeemOwnerCodeInput.safeParse(body)
    if (!parsed.success) {
      throw invalid()
    }
    return this.authService.redeemOwnerCode(parsed.data.claimToken, requestMeta(ip, userAgent))
  }
}
