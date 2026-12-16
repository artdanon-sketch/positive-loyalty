import { BadRequestException, Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { SocialLoginInput, TelegramClaimInput } from '@positive/contracts'
import type { GuestLinkLoginResult } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { currentGuestId } from './current-guest'
import { GuestAuthService } from './guest-auth.service'
import { GuestGuard } from './guest.guard'
import { TelegramLoginService } from './telegram-login.service'

/**
 * Второй способ входа к той же карте. docs/02, раздел 1.3.2.
 *
 * Начало обмена с Telegram — прежнее, `POST /auth/social/telegram/start`: там выдаётся
 * ссылка на бота, и она не знает, вход это или привязка. Решает, кто забирает ответ.
 */
@ApiTags('guest')
@Controller('guest/logins')
@Public()
@UseGuards(GuestGuard)
@ApiOkResponse({ description: 'state: READY — привязан; у Telegram ещё PENDING и EXPIRED' })
@ApiBadRequestResponse({ description: 'Тело запроса не соответствует контракту' })
@ApiUnauthorizedResponse({ description: 'Нет гостевого токена либо Google не подтвердил аккаунт' })
@ApiConflictResponse({
  description:
    'LOGIN_HAS_OWN_CARD — у аккаунта своя карта с заведениями; ' +
    'LOGIN_ALREADY_LINKED — к карте уже привязан другой аккаунт того же вида',
})
export class GuestLoginsController {
  constructor(
    private readonly guestAuth: GuestAuthService,
    private readonly telegramLogin: TelegramLoginService,
  ) {}

  @Post('google')
  @HttpCode(200)
  @ApiOperation({ summary: 'Привязать Google к своей карте' })
  async google(@Body() body: unknown): Promise<GuestLinkLoginResult> {
    const parsed = SocialLoginInput.safeParse(body)

    if (!parsed.success) {
      throw invalid()
    }

    await this.guestAuth.linkGoogle(currentGuestId(), parsed.data.idToken)

    return { state: 'READY' }
  }

  @Post('telegram')
  @HttpCode(200)
  @ApiOperation({ summary: 'Привязать Telegram к своей карте — после подтверждения в боте' })
  async telegram(@Body() body: unknown): Promise<GuestLinkLoginResult> {
    const parsed = TelegramClaimInput.safeParse(body)

    if (!parsed.success) {
      throw invalid()
    }

    return {
      state: await this.telegramLogin.claimForLink(
        currentGuestId(),
        parsed.data.requestId,
        parsed.data.claimSecret,
      ),
    }
  }
}

/** Без имён полей: в значениях лежат токен и секрет, подробностям разбора тут не место. */
const invalid = (): BadRequestException =>
  new BadRequestException({
    error: { code: 'VALIDATION_FAILED', message: 'Некорректный запрос' },
  })
