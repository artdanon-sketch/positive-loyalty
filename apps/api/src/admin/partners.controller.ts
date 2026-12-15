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
import { IdempotencyKeyHeader, PartnerPayoutInput } from '@positive/contracts'
import type { AdminPartnerList, PartnerPayoutResult } from '@positive/contracts'

import { Roles } from '../common/tenant/roles.decorator'

import { PartnersService } from './partners.service'

/**
 * Отчёт «Партнёры» — блогеры заведения и «Выплачено». docs/02, раздел 5.6.11.
 *
 * Смотрят владелец и менеджер; отмечает выплату только владелец — это деньги
 * заведения, как «Выплачено» за друзей.
 */
@ApiTags('admin')
@Controller('admin/partners')
@Roles('OWNER', 'MANAGER')
export class PartnersController {
  constructor(private readonly partners: PartnersService) {}

  @Get()
  @ApiOperation({ summary: 'Блогеры: гости, заказы, выручка, начислено, выплачено, к выплате' })
  @ApiOkResponse({ description: 'Включённые сверху' })
  @ApiForbiddenResponse({ description: 'Владелец и менеджер' })
  async list(): Promise<AdminPartnerList> {
    return this.partners.list()
  }

  @Post(':partnerId/payouts')
  @Roles('OWNER')
  @HttpCode(201)
  @ApiOperation({ summary: 'Отметить «Выплачено» блогеру — сумма и как выплатили' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Один ключ на одно нажатие' })
  @ApiCreatedResponse({ description: 'Выплата записана; повтор с тем же ключом возвращает её же' })
  @ApiBadRequestResponse({ description: 'Нет ключа повтора или комментария; сумма вне границ' })
  @ApiForbiddenResponse({ description: 'Только владелец' })
  @ApiNotFoundResponse({ description: 'PARTNER_NOT_FOUND' })
  @ApiConflictResponse({
    description:
      'INSUFFICIENT_PARTNER_DUE — больше, чем к выплате; IDEMPOTENCY_KEY_REUSED; ' +
      'PARTNER_NOT_LINKED — баллами, а блогер не привязан',
  })
  async payout(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: unknown,
  ): Promise<PartnerPayoutResult> {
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

    const parsed = PartnerPayoutInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: parsed.error.issues[0]?.message ?? 'Некорректный запрос',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.partners.payout(partnerId, parsed.data, key.data)
  }
}
