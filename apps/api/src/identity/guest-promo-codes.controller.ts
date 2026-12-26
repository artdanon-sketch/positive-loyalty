import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common'
import { ApiBadRequestResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { ClaimPromoCodeInput, ClaimPromoInviteInput } from '@positive/contracts'
import type {
  ClaimPromoCodeResult,
  ClaimPromoInviteResult,
  GuestPromoCodes,
} from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { GuestGuard } from './guest.guard'
import { GuestPromoCodesService } from './guest-promo-codes.service'

/** Промокоды POSitive в приложении гостя: свои коды и ввод кода. docs/02, раздел 2.19. */
@ApiTags('guest')
@Controller('guest/promo-codes')
@Public()
@UseGuards(GuestGuard)
export class GuestPromoCodesController {
  constructor(private readonly codes: GuestPromoCodesService) {}

  @Get()
  @ApiOperation({
    summary: 'Промокоды гостя по всем заведениям на кассе POSitive',
    description: 'Введённые гостем и подписанные на его телефон; спрашивается у POSitive.',
  })
  @ApiOkResponse({ description: 'Коды с состоянием; state=down — POSitive не ответила' })
  async list(): Promise<GuestPromoCodes> {
    return this.codes.list()
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Ввести промокод',
    description: 'Проверяет POSitive. Отказ — ответ с причиной, а не ошибка; попытки ограничены.',
  })
  @ApiOkResponse({ description: 'Код привязан к гостю или причина отказа' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED — пустой или слишком длинный код' })
  async claim(@Body() body: unknown): Promise<ClaimPromoCodeResult> {
    const input = ClaimPromoCodeInput.safeParse(body)
    if (!input.success) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Введите промокод' },
      })
    }
    return this.codes.claim(input.data.code)
  }

  @Post('invite')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Принять промокод по ссылке-приглашению',
    description:
      'Ключ одноразовый: первый вошедший получает код и становится гостем заведения. Повтор тем же ' +
      'гостем — «уже ваш».',
  })
  @ApiOkResponse({ description: 'Код добавлен или причина отказа' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED' })
  async invite(@Body() body: unknown): Promise<ClaimPromoInviteResult> {
    const input = ClaimPromoInviteInput.safeParse(body)
    if (!input.success) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Ссылка повреждена' },
      })
    }
    return this.codes.claimInvite(input.data)
  }
}
