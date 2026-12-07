import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import {
  IdempotencyKeyHeader,
  ReferralPayoutInput,
  SetReferralModeInput,
} from '@positive/contracts'
import type { AdminReferralCash, ReferralPayoutResult } from '@positive/contracts'
import type { ZodType } from 'zod'

import { Roles } from '../common/tenant/roles.decorator'
import { GuestReferralCashService } from './guest-referral-cash.service'

const parseBody = <T>(schema: ZodType<T>, body: unknown): T => {
  const parsed = schema.safeParse(body)

  if (!parsed.success) {
    throw new BadRequestException({
      error: {
        code: 'VALIDATION_FAILED',
        message: parsed.error.issues[0]?.message ?? 'Некорректный запрос',
        details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
      },
    })
  }

  return parsed.data
}

/**
 * Награда за друзей в карточке гостя: баллами или деньгами, и «Выплачено».
 * docs/02, раздел 5.6.9.
 *
 * Только владелец: выбор способа и отметка выплаты — деньги заведения (docs/05),
 * как ручная правка баллов.
 */
@ApiTags('admin')
@Controller('admin/guests/:guestId/referral-cash')
@Roles('OWNER')
export class GuestReferralCashController {
  constructor(private readonly cash: GuestReferralCashService) {}

  @Get()
  @ApiOperation({ summary: 'Способ награды за друзей, заработано, к выплате, история' })
  @ApiOkResponse({ description: 'Сводка; история — последние строки денег' })
  @ApiForbiddenResponse({ description: 'Только владелец' })
  @ApiNotFoundResponse({ description: 'Гость не участвует в программе этого заведения' })
  async get(@Param('guestId', ParseUUIDPipe) guestId: string): Promise<AdminReferralCash> {
    return this.cash.get(guestId)
  }

  @Put('mode')
  @HttpCode(200)
  @ApiOperation({ summary: 'Награда за друзей баллами или деньгами' })
  @ApiOkResponse({ description: 'Сводка после правки; начисленное раньше не переносится' })
  @ApiBadRequestResponse({ description: 'mode — POINTS или CASH' })
  @ApiForbiddenResponse({ description: 'Только владелец' })
  @ApiNotFoundResponse({ description: 'Гость не участвует в программе этого заведения' })
  async setMode(
    @Param('guestId', ParseUUIDPipe) guestId: string,
    @Body() body: unknown,
  ): Promise<AdminReferralCash> {
    return this.cash.setMode(guestId, parseBody(SetReferralModeInput, body).mode)
  }

  @Post('payouts')
  @HttpCode(201)
  @ApiOperation({ summary: 'Отметить «Выплачено» — сумма и как выплатили' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Один ключ на одно нажатие' })
  @ApiCreatedResponse({ description: 'Выплата записана; повтор с тем же ключом возвращает её же' })
  @ApiBadRequestResponse({ description: 'Нет ключа повтора или комментария; сумма вне границ' })
  @ApiForbiddenResponse({ description: 'Только владелец' })
  @ApiNotFoundResponse({ description: 'Гость не участвует в программе этого заведения' })
  @ApiConflictResponse({
    description: 'INSUFFICIENT_REFERRAL_CASH — больше, чем к выплате; IDEMPOTENCY_KEY_REUSED',
  })
  async payout(
    @Param('guestId', ParseUUIDPipe) guestId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: unknown,
  ): Promise<ReferralPayoutResult> {
    const key = IdempotencyKeyHeader.safeParse(idempotencyKey)

    if (!key.success) {
      throw new BadRequestException({
        error: {
          code: 'IDEMPOTENCY_KEY_REQUIRED',
          message:
            'Нужен заголовок Idempotency-Key: без него повтор нажатия отметил бы выплату дважды',
        },
      })
    }

    return this.cash.payout(guestId, parseBody(ReferralPayoutInput, body), key.data)
  }
}
