import { BadRequestException, Body, Controller, Get, Put } from '@nestjs/common'
import { ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger'
import { ChangePasswordInput } from '@positive/contracts'
import type { AccountState } from '@positive/contracts'

import { AuthService } from './auth.service'

/**
 * Свой аккаунт вошедшего сотрудника. Не `@Public`: за гвардом — только с действующим
 * токеном, и каждый меняет лишь СВОЙ пароль (сотрудник берётся из токена, не из тела).
 * docs/02, раздел 1.6.
 */
@ApiTags('account')
@Controller('account')
@ApiUnauthorizedResponse({ description: 'Нет действующего токена' })
export class AccountController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  @ApiOperation({ summary: 'Свой аккаунт: почта и задан ли пароль' })
  @ApiOkResponse({ description: 'Состояние аккаунта' })
  async state(): Promise<AccountState> {
    return this.auth.accountState()
  }

  @Put('password')
  @ApiOperation({ summary: 'Сменить свой пароль' })
  @ApiOkResponse({ description: 'Пароль изменён' })
  async setPassword(@Body() body: unknown): Promise<AccountState> {
    const parsed = ChangePasswordInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: parsed.error.issues[0]?.message ?? 'Некорректный запрос',
        },
      })
    }

    return this.auth.changePassword(parsed.data)
  }
}
