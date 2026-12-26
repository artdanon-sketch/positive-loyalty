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
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import { IdempotencyKeyHeader, VisitMarkInput } from '@positive/contracts'
import type {
  PosVisitCard,
  PosVisitGuest,
  VisitGiftRedeemResult,
  VisitMarkResult,
} from '@positive/contracts'

import { Roles } from '../common/tenant/roles.decorator'
import { TenantContext } from '../common/tenant/tenant-context'
import { VisitCardService } from '../core/visit-card.service'
import type { VisitActor } from '../core/visit-card.service'

const actor = (): VisitActor => {
  const { tenantId, actorId, role } = TenantContext.getOrThrow()
  return { tenantId, staffId: actorId, role }
}

const keyOf = (header: string | undefined): string => {
  const key = IdempotencyKeyHeader.safeParse(header)
  if (!key.success) {
    throw new BadRequestException({
      error: {
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Нужен заголовок Idempotency-Key: без него повтор нажатия сработал бы дважды',
      },
    })
  }
  return key.data
}

/**
 * Карточка посещений на кассе. docs/02, раздел 3.13.
 *
 * Сервера кассы POSitive (`POS_LINK`) здесь нет: отметку ставит человек, а не чек.
 */
@ApiTags('pos')
@Controller('pos/visit-card')
@Roles('CASHIER', 'MANAGER', 'OWNER')
@ApiForbiddenResponse({ description: 'Нет роли кассы' })
export class PosVisitCardController {
  constructor(private readonly visits: VisitCardService) {}

  @Get()
  @ApiOperation({ summary: 'Настройки карточки и услуги, которые можно отметить' })
  @ApiOkResponse({ description: 'card: null — заведение карточкой не пользуется' })
  async card(): Promise<PosVisitCard> {
    return this.visits.forTill(actor().tenantId)
  }

  @Get('guests/:membershipId')
  @ApiOperation({ summary: 'Карточка гостя: отметки, лидер, готовые подарки' })
  @ApiOkResponse({ description: 'Состояние карточки' })
  @ApiNotFoundResponse({ description: 'Гость не участвует в программе этого заведения' })
  @ApiConflictResponse({ description: 'VISIT_CARD_OFF — карточки в заведении нет' })
  async guest(@Param('membershipId', ParseUUIDPipe) membershipId: string): Promise<PosVisitGuest> {
    return this.visits.tillGuest(actor(), membershipId)
  }

  @Post('marks')
  @HttpCode(200)
  @ApiOperation({ summary: 'Отметить услугу' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Один ключ на одно нажатие' })
  @ApiOkResponse({ description: 'Карточка после отметки; gift — подарок, который она принесла' })
  @ApiBadRequestResponse({ description: 'Нет ключа повтора или неверный запрос' })
  @ApiNotFoundResponse({ description: 'Нет такого гостя или услуги' })
  @ApiConflictResponse({ description: 'VISIT_CARD_OFF или IDEMPOTENCY_KEY_REUSED' })
  async mark(
    @Headers('idempotency-key') header: string | undefined,
    @Body() body: unknown,
  ): Promise<VisitMarkResult> {
    const key = keyOf(header)
    const parsed = VisitMarkInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: parsed.error.issues[0]?.message ?? 'Некорректный запрос',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.visits.mark(actor(), parsed.data, key)
  }

  @Post('marks/:id/void')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Отменить отметку',
    description:
      'Кассир — свою и в течение 15 минут, менеджер и владелец — любую. Невыданный подарок, ' +
      'в который она вошла, отменяется вместе с ней, остальные отметки возвращаются в счёт.',
  })
  @ApiOkResponse({ description: 'Карточка после отмены; повтор ничего не меняет' })
  @ApiNotFoundResponse({ description: 'Нет такой отметки' })
  @ApiConflictResponse({ description: 'VISIT_GIFT_ALREADY_GIVEN — подарок уже выдан' })
  async voidMark(@Param('id', ParseUUIDPipe) id: string): Promise<PosVisitGuest> {
    return this.visits.voidMark(actor(), id)
  }

  @Post('gifts/:id/redeem')
  @HttpCode(200)
  @ApiOperation({ summary: 'Выдать подарок. Новой отметки не ставит' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Один ключ на одно нажатие' })
  @ApiOkResponse({ description: 'Подарок выдан; повтор с тем же ключом — replayed: true' })
  @ApiBadRequestResponse({ description: 'Нет ключа повтора' })
  @ApiNotFoundResponse({ description: 'Нет такого подарка' })
  @ApiConflictResponse({ description: 'VISIT_GIFT_ALREADY_GIVEN или VISIT_GIFT_VOID' })
  async redeem(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') header: string | undefined,
  ): Promise<VisitGiftRedeemResult> {
    return this.visits.redeem(actor(), id, keyOf(header))
  }
}
