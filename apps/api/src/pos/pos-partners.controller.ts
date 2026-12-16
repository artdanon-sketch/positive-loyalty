import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Put,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import {
  PartnerPromoCode,
  PartnerRefundInput,
  PartnerSaleInput,
  PutPartnerInput,
} from '@positive/contracts'
import type {
  PartnerRefundResult,
  PartnerSaleResult,
  PosPartnerSummary,
  PutPartnerResult,
} from '@positive/contracts'
import type { ZodType } from 'zod'

import { TenantContext } from '../common/tenant/tenant-context'
import { Roles } from '../common/tenant/roles.decorator'
import { PartnerService } from '../core/partner.service'

import { PosPartnersService } from './pos-partners.service'

const parse = <T>(schema: ZodType<T>, value: unknown): T => {
  const parsed = schema.safeParse(value)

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
 * Партнёры-блогеры для кассы POSitive. docs/02, раздел 3.11 · контракт v1.
 *
 * Связка кассы и владелец: блогера заводят в POSik, а не у стойки. Повторы
 * безопасны: PUT — по промокоду, продажа — по чеку (UUID до первого «:»),
 * возврат — накопленной суммой. Заголовок повтора POSitive шлёт, но ключом
 * служит чек: касса, потерявшая связь, повторяет тот же чек и с новым ключом.
 */
@ApiTags('pos')
@Controller('pos/partners')
@Roles('POS_LINK', 'OWNER')
export class PosPartnersController {
  constructor(
    private readonly posPartners: PosPartnersService,
    private readonly partners: PartnerService,
  ) {}

  @Put(':promoCode')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Завести или обновить блогера',
    description:
      'Идемпотентно по промокоду. claimUrl — одноразовое приглашение блогеру, только в ответе, ' +
      'который его выпустил.',
  })
  @ApiOkResponse({ description: 'partnerId, код источника, ссылки; claimUrl — если выпущен' })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED — промокод или тело не прошли проверку',
  })
  @ApiForbiddenResponse({ description: 'Только связка кассы и владелец' })
  @ApiConflictResponse({ description: 'phone_taken_by_partner — телефон у блогера с другим кодом' })
  async put(@Param('promoCode') raw: string, @Body() body: unknown): Promise<PutPartnerResult> {
    return this.posPartners.put(parse(PartnerPromoCode, raw), parse(PutPartnerInput, body))
  }

  @Post('sales')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Продажа по промокоду блогера после оплаты',
    description:
      'Один чек — одно начисление, в каком бы порядке ни пришли sales и transactions/commit. ' +
      'Повтор возвращает первый ответ; unknown_code — не окончательный: после PUT блогера тот же ' +
      'чек начислится.',
  })
  @ApiOkResponse({
    description: 'status: credited | self | other_partner | expired | inactive | unknown_code',
  })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED' })
  @ApiForbiddenResponse({ description: 'Только связка кассы и владелец' })
  async sale(@Body() body: unknown): Promise<PartnerSaleResult> {
    const { tenantId } = TenantContext.getOrThrow()
    return this.partners.recordSale(tenantId, parse(PartnerSaleInput, body))
  }

  @Post('sales/:receiptId/refund')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Возврат по чеку блогера — сумма накопленно',
    description: 'Снимает начисление соразмерно; повтор той же суммы ничего не снимает.',
  })
  @ApiOkResponse({ description: 'Сколько осталось начислено за чек и сколько снято сейчас' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED' })
  @ApiForbiddenResponse({ description: 'Только связка кассы и владелец' })
  @ApiNotFoundResponse({ description: 'SALE_NOT_FOUND — продажи по этому чеку не было' })
  async refund(
    @Param('receiptId') rawReceipt: string,
    @Body() body: unknown,
  ): Promise<PartnerRefundResult> {
    const { tenantId } = TenantContext.getOrThrow()
    const receiptId = parse(PartnerSaleInput.shape.receiptId, rawReceipt)
    const result = await this.partners.refund(
      tenantId,
      receiptId,
      parse(PartnerRefundInput, body).refundedMoney,
    )

    if (result === null) {
      throw new NotFoundException({
        error: { code: 'SALE_NOT_FOUND', message: 'Продажи по этому чеку не было' },
      })
    }

    return result
  }

  @Get(':promoCode')
  @ApiOperation({ summary: 'Сводка блогера для POSik' })
  @ApiOkResponse({ description: 'Гости, заказы, выручка, начислено, выплачено, к выплате' })
  @ApiForbiddenResponse({ description: 'Только связка кассы и владелец' })
  @ApiNotFoundResponse({ description: 'PARTNER_NOT_FOUND — блогера с таким промокодом нет' })
  async summary(@Param('promoCode') raw: string): Promise<PosPartnerSummary> {
    return this.posPartners.summary(parse(PartnerPromoCode, raw))
  }
}
