import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import { PartnerClaimInput } from '@positive/contracts'
import type { GuestPartner, PartnerClaimResult } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { GuestPartnerService } from './guest-partner.service'
import { GuestGuard } from './guest.guard'

/**
 * «Я партнёр» в карте гостя и приглашение блогеру. docs/02, раздел 2.15.
 *
 * Заведение — в адресе: кошелёк общий на всю сеть. Чужую сводку не получить —
 * ищется только партнёр с участием этого гостя.
 */
@ApiTags('guest')
@Controller('guest/venues/:tenantId/partner')
@Public()
@UseGuards(GuestGuard)
export class GuestPartnerController {
  constructor(private readonly partners: GuestPartnerService) {}

  @Get()
  @ApiOperation({ summary: 'Я партнёр: промокод, ссылка, гости, начислено и к выплате' })
  @ApiOkResponse({ description: 'Сводка блогера' })
  @ApiNotFoundResponse({ description: 'PARTNER_NOT_FOUND — гость не партнёр этого заведения' })
  async mine(@Param('tenantId', ParseUUIDPipe) tenantId: string): Promise<GuestPartner> {
    return this.partners.mine(tenantId)
  }

  @Post('claim')
  @HttpCode(200)
  @ApiOperation({ summary: 'Стать партнёром по одноразовому приглашению' })
  @ApiOkResponse({ description: 'Заведение и промокод; участие стало участием блогера' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED — токен не того вида' })
  @ApiNotFoundResponse({ description: 'CLAIM_NOT_FOUND — приглашения нет или оно использовано' })
  @ApiConflictResponse({ description: 'ALREADY_PARTNER — гость уже партнёр с другим кодом' })
  async claim(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() body: unknown,
  ): Promise<PartnerClaimResult> {
    const parsed = PartnerClaimInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Некорректное приглашение' },
      })
    }

    return this.partners.claim(tenantId, parsed.data.token)
  }
}
