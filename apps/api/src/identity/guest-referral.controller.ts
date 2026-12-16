import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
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
import { AcceptReferralInput, ReferralCode } from '@positive/contracts'
import type {
  AcceptReferralResult,
  GuestReferral,
  GuestReferralDetail,
  GuestReferralEarnings,
  InvitePreview,
  InvitePreviewDetail,
} from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { GuestReferralService } from './guest-referral.service'
import { GuestGuard } from './guest.guard'

/**
 * «Пригласить друга». docs/02, раздел 2.5 · docs/11, У6.
 *
 * Заведение — в адресе, а не в токене: у гостя нет своего заведения, кошелёк
 * общий на всю сеть. Границу держит база: без участия или кода в этом заведении
 * ответа нет.
 */
@ApiTags('guest')
@Controller('guest/venues/:tenantId/referral')
@Public()
@UseGuards(GuestGuard)
export class GuestReferralController {
  constructor(private readonly referrals: GuestReferralService) {}

  @Get()
  @ApiOperation({ summary: 'Код приглашения, сколько друзей пришло и за скольких получены баллы' })
  @ApiOkResponse({
    description: 'Код появляется при первом открытии; приглашения выключены — кода нет',
  })
  @ApiNotFoundResponse({ description: 'Гость ещё не бывал в этом заведении' })
  async referral(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query('detail') detail?: string,
  ): Promise<GuestReferral | GuestReferralDetail> {
    // Без detail — прежний ответ: строгая схема старых сборок карты не знает `earned`.
    return detail === '1'
      ? this.referrals.referralDetail(tenantId)
      : this.referrals.referral(tenantId)
  }

  @Get('earnings')
  @ApiOperation({ summary: 'Сколько заработано на друзьях, к выплате и список друзей' })
  @ApiOkResponse({ description: 'Сумма — баллы и деньги вместе; имена друзей сокращены' })
  @ApiNotFoundResponse({ description: 'Гость ещё не бывал в этом заведении' })
  async earnings(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
  ): Promise<GuestReferralEarnings> {
    return this.referrals.earnings(tenantId)
  }

  @Post('accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Стать гостем заведения по приглашению друга' })
  @ApiOkResponse({ description: 'joined: false — гость уже был гостем заведения' })
  @ApiBadRequestResponse({ description: 'Код не из восьми букв и цифр' })
  @ApiNotFoundResponse({
    description: 'INVITE_NOT_FOUND — кода нет в этом заведении или приглашения выключены',
  })
  @ApiConflictResponse({ description: 'SELF_REFERRAL — своя ссылка' })
  async accept(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() body: unknown,
  ): Promise<AcceptReferralResult> {
    const parsed = AcceptReferralInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: parsed.error.issues[0]?.message ?? 'Некорректный запрос',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.referrals.accept(tenantId, parsed.data.code)
  }
}

/**
 * Что видит друг по ссылке до входа (круг 3, В1). Публичный: токена у него ещё нет.
 * Имя пригласившего — сокращённое, телефона нет; код без права вступить не даёт.
 */
@ApiTags('guest')
@Controller('guest/venues/:tenantId/invite-preview')
@Public()
export class GuestInvitePreviewController {
  constructor(private readonly referrals: GuestReferralService) {}

  @Get()
  @ApiOperation({ summary: 'Куда зовёт ссылка, кто зовёт и что получит новый гость' })
  @ApiOkResponse({
    description: 'inviterName — сокращённо; welcome — приветственный подарок или null',
  })
  @ApiBadRequestResponse({ description: 'Код не из восьми букв и цифр' })
  @ApiNotFoundResponse({ description: 'INVITE_NOT_FOUND — заведения нет или код не действует' })
  async preview(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query('ref') ref?: string,
    @Query('detail') detail?: string,
  ): Promise<InvitePreview | InvitePreviewDetail> {
    const show = async (code: string | null): Promise<InvitePreview | InvitePreviewDetail> =>
      // Без detail — прежний ответ: строгая схема стоящих сборок вывески не знает.
      detail === '1'
        ? this.referrals.previewDetail(tenantId, code)
        : this.referrals.preview(tenantId, code)

    if (ref === undefined || ref === '') {
      return show(null)
    }

    const code = ReferralCode.safeParse(ref)
    if (!code.success) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Код приглашения — восемь букв и цифр' },
      })
    }

    return show(code.data)
  }
}
