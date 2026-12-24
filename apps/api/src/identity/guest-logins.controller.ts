import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Ip,
  Post,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { GuestLinkGoogleInput, GuestLinkTelegramInput } from '@positive/contracts'
import type { GuestLinkLoginResult, TelegramLoginStartResult } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { currentGuestId } from './current-guest'
import { GuestAuthService } from './guest-auth.service'
import { GuestGuard } from './guest.guard'
import { TelegramLoginService } from './telegram-login.service'

/**
 * Второй способ входа к той же карте. docs/02, раздел 1.3.2.
 *
 * Начало обмена с Telegram — своё, а не общее со входом: бот спрашивает человека, что именно
 * произойдёт, и ссылка на вход не может оказаться привязкой к чужой карте.
 */
@ApiTags('guest')
@Controller('guest/logins')
@Public()
@UseGuards(GuestGuard)
@ApiOkResponse({
  description:
    'state: READY — привязан; у Telegram ещё PENDING и EXPIRED; ' +
    'на merge: ask — PENDING с merge: что получится после слияния карт',
})
@ApiBadRequestResponse({ description: 'Тело запроса не соответствует контракту' })
@ApiUnauthorizedResponse({ description: 'Нет гостевого токена либо Google не подтвердил аккаунт' })
@ApiConflictResponse({
  description:
    'LOGIN_HAS_OWN_CARD — у аккаунта своя карта с заведениями; ' +
    'CURRENT_CARD_EMPTY — то же, но пуста как раз текущая: войти надо тем аккаунтом; ' +
    'LOGIN_ALREADY_LINKED — к карте уже привязан другой аккаунт того же вида; ' +
    'CARDS_CANNOT_MERGE — на merge карты не сливаются, причина в reason',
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
    const parsed = GuestLinkGoogleInput.safeParse(body)

    if (!parsed.success) {
      throw invalid()
    }

    const offer = await this.guestAuth.linkGoogle(
      currentGuestId(),
      parsed.data.idToken,
      parsed.data.merge,
    )

    return offer === null ? { state: 'READY' } : { state: 'PENDING', merge: offer }
  }

  @Post('telegram/start')
  @HttpCode(200)
  @ApiOperation({ summary: 'Начать привязку Telegram: одноразовая ссылка на бота' })
  async telegramStart(@Ip() ip: string): Promise<TelegramLoginStartResult> {
    return this.telegramLogin.start(ip, currentGuestId())
  }

  @Post('telegram')
  @HttpCode(200)
  @ApiOperation({ summary: 'Привязать Telegram к своей карте — после подтверждения в боте' })
  async telegram(@Body() body: unknown): Promise<GuestLinkLoginResult> {
    const parsed = GuestLinkTelegramInput.safeParse(body)

    if (!parsed.success) {
      throw invalid()
    }

    return this.telegramLogin.claimForLink(
      currentGuestId(),
      parsed.data.requestId,
      parsed.data.claimSecret,
      parsed.data.merge,
    )
  }
}

/** Без имён полей: в значениях лежат токен и секрет, подробностям разбора тут не место. */
const invalid = (): BadRequestException =>
  new BadRequestException({
    error: { code: 'VALIDATION_FAILED', message: 'Некорректный запрос' },
  })
