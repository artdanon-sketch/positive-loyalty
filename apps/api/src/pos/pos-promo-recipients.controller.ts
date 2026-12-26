import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import { FindPromoRecipientInput, SendPromoMessageInput } from '@positive/contracts'
import type {
  FindPromoRecipientResult,
  PromoInviteLink,
  SendPromoMessageResult,
} from '@positive/contracts'
import type { ZodType } from 'zod'

import { Roles } from '../common/tenant/roles.decorator'
import { TenantContext } from '../common/tenant/tenant-context'
import { PromoRecipientService } from '../identity/promo-recipient.service'

const parse = <T>(schema: ZodType<T>, value: unknown): T => {
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    // Значений не пересказываем: в теле ник и текст гостю.
    throw new BadRequestException({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Некорректный запрос',
        details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
      },
    })
  }
  return parsed.data
}

/**
 * Промокод конкретному гостю. docs/02, раздел 3.12.
 *
 * Связка кассы и владелец: у стойки ник гостя не ищут. Поиск — POST: ник в адресе
 * остался бы в журналах запросов.
 */
@ApiTags('pos')
@Controller('pos/promo-recipients')
@Roles('POS_LINK', 'OWNER')
export class PosPromoRecipientsController {
  constructor(private readonly recipients: PromoRecipientService) {}

  @Post('find')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Гость заведения по нику Telegram',
    description:
      'Ник сверяется с Telegram по числовому id. Чужой, прежний и выдуманный — not_found.',
  })
  @ApiOkResponse({ description: 'found | not_found | unverified (Telegram не ответил)' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED' })
  @ApiForbiddenResponse({ description: 'Только связка кассы и владелец' })
  async find(@Body() body: unknown): Promise<FindPromoRecipientResult> {
    const { tenantId } = TenantContext.getOrThrow()
    return this.recipients.find(tenantId, parse(FindPromoRecipientInput, body).username)
  }

  @Get('invite-link')
  @ApiOperation({ summary: 'Начало ссылки-приглашения; ключ дописывает касса' })
  @ApiOkResponse({ description: 'prefix; null — ни бота, ни адреса карты нет' })
  @ApiForbiddenResponse({ description: 'Только связка кассы и владелец' })
  async inviteLink(): Promise<PromoInviteLink> {
    return this.recipients.inviteLink(TenantContext.getOrThrow().tenantId)
  }

  @Post('messages')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Написать гостю о промокоде ботом',
    description: 'Повтор той же попытки (promoId + attempt) второго сообщения не шлёт.',
  })
  @ApiOkResponse({ description: 'Что стало с сообщением или отказ гостя' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED' })
  @ApiForbiddenResponse({ description: 'Только связка кассы и владелец' })
  async send(@Body() body: unknown): Promise<SendPromoMessageResult> {
    const { tenantId } = TenantContext.getOrThrow()
    return this.recipients.send(tenantId, parse(SendPromoMessageInput, body))
  }
}
