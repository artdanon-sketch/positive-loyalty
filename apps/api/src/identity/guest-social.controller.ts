import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
} from '@nestjs/common'
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { SocialLoginInput, TelegramClaimInput, TelegramMiniAppInput } from '@positive/contracts'
import type {
  GuestAuthResult,
  TelegramBotName,
  TelegramClaimResult,
  TelegramLoginStartResult,
} from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { GuestAuthService } from './guest-auth.service'
import { TelegramBotService } from './telegram-bot.service'
import { TelegramLoginService } from './telegram-login.service'

/**
 * Вход гостя через аккаунт. Публичный по определению: токена ещё нет.
 *
 * Отдельный контроллер, а не ещё один метод рядом с кодами подтверждения:
 * пути разные (`auth/social` против `auth/otp`), и способы разные по сути —
 * там мы САМИ подтверждаем личность кодом, здесь принимаем чужое подтверждение
 * и обязаны его проверить.
 */
@ApiTags('auth')
@Controller('auth/social')
@Public()
export class GuestSocialController {
  constructor(
    private readonly guestAuthService: GuestAuthService,
    private readonly telegramLogin: TelegramLoginService,
    private readonly bot: TelegramBotService,
  ) {}

  /**
   * Наружу — только имена полей. В значении лежит токен, а в токене почта
   * и имя человека: подробностям разбора там не место.
   */
  private invalid(fields: string[]): BadRequestException {
    return new BadRequestException({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Некорректный запрос',
        details: { fields },
      },
    })
  }

  @Post('google')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Войти через аккаунт Google' })
  @ApiResponse({ status: 200, description: 'Вход выполнен, выданы токены гостя' })
  @ApiResponse({ status: 400, description: 'Тело запроса не соответствует контракту' })
  @ApiResponse({ status: 401, description: 'Токен Google не принят' })
  async google(@Body() body: unknown): Promise<GuestAuthResult> {
    const parsed = SocialLoginInput.safeParse(body)

    if (!parsed.success) {
      throw this.invalid(parsed.error.issues.map((issue) => issue.path.join('.')))
    }

    return this.guestAuthService.loginWithGoogle(parsed.data.idToken)
  }

  /** Кем открыть карту внутри Telegram: страница выбора по ссылке друга или табличке. */
  @Get('telegram/bot')
  @ApiOperation({ summary: 'Имя бота для ссылки «Открыть в Telegram»' })
  @ApiResponse({ status: 200, description: '{ botUsername } — или null, если бота нет' })
  async telegramBot(): Promise<TelegramBotName> {
    return { botUsername: await this.bot.usernameOrNull() }
  }

  /**
   * Начать вход через Telegram: сервер выдаёт одноразовую ссылку на бота.
   *
   * Тела у запроса нет — предъявлять пока нечего. Адрес клиента нужен ровно
   * для ограничения частоты: эндпоинт публичный и создаёт строку в базе.
   */
  @Post('telegram/start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Начать вход через Telegram' })
  @ApiResponse({ status: 200, description: 'Ссылка на бота выдана' })
  @ApiResponse({ status: 400, description: 'Вход через Telegram не настроен либо слишком часто' })
  async telegramStart(@Ip() ip: string): Promise<TelegramLoginStartResult> {
    return this.telegramLogin.start(ip)
  }

  /**
   * Спросить результат. Отвечает всегда `200`: «ещё нет» — это нормальный ход
   * обмена, а не ошибка, и превращать ожидание в отказ значит заставлять
   * приложение разбирать коды состояния вместо чтения поля.
   */
  @Post('telegram/claim')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Забрать сессию после подтверждения в Telegram' })
  @ApiResponse({ status: 200, description: 'Состояние входа: PENDING, READY или EXPIRED' })
  @ApiResponse({ status: 400, description: 'Тело запроса не соответствует контракту' })
  async telegramClaim(@Body() body: unknown): Promise<TelegramClaimResult> {
    const parsed = TelegramClaimInput.safeParse(body)

    if (!parsed.success) {
      throw this.invalid(parsed.error.issues.map((issue) => issue.path.join('.')))
    }

    return this.telegramLogin.claim(parsed.data.requestId, parsed.data.claimSecret)
  }

  /**
   * Вход из мини-приложения Telegram — в один шаг, без обмена ссылками.
   *
   * Разница с `telegram/start` + `telegram/claim` в том, КТО кому предъявляет
   * подтверждение. Там гость идёт к боту и бот сообщает нам, что это он; здесь
   * Telegram сам открыл нашу страницу и вложил в неё подписанные данные — идти
   * никуда не нужно, достаточно проверить подпись ключом бота.
   */
  @Post('telegram/mini-app')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Войти из мини-приложения Telegram' })
  @ApiResponse({ status: 200, description: 'Вход выполнен, выданы токены гостя' })
  @ApiResponse({ status: 400, description: 'Тело запроса не соответствует контракту' })
  @ApiResponse({ status: 401, description: 'Подпись Telegram не принята' })
  async telegramMiniApp(@Body() body: unknown): Promise<GuestAuthResult> {
    const parsed = TelegramMiniAppInput.safeParse(body)

    if (!parsed.success) {
      throw this.invalid(parsed.error.issues.map((issue) => issue.path.join('.')))
    }

    return this.telegramLogin.loginFromMiniApp(parsed.data.initData)
  }

  /** Карта открыта в прежнем боте (старый QR, «Моя карта» в старом чате) — куда звать гостя. */
  @Post('telegram/moved')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Переехал ли бот, в котором открыта карта' })
  @ApiResponse({ status: 200, description: '{ botUsername } нового бота — или null' })
  @ApiResponse({ status: 400, description: 'Тело запроса не соответствует контракту' })
  async telegramMoved(@Body() body: unknown): Promise<TelegramBotName> {
    const parsed = TelegramMiniAppInput.safeParse(body)

    if (!parsed.success) {
      throw this.invalid(parsed.error.issues.map((issue) => issue.path.join('.')))
    }

    return { botUsername: await this.telegramLogin.movedTo(parsed.data.initData) }
  }
}
