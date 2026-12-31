import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { GuestCardCode } from '@positive/contracts'
import { z } from 'zod'

import { Public } from '../common/tenant/public.decorator'

import { SiteCardCodeService, type SiteCardGuest } from './site-card-code.service'

const SiteCardCodeInput = z.object({
  code: GuestCardCode,
  /** Кухня заказа: `kefir` / `thainuki` — в каком заведении ключа оформить участие. */
  venue: z.string().max(40).optional(),
})

/**
 * Код карты гостя на сайте заведения (31.12.2026). Зовёт сервер сайта (edge-функция `bonus-code`)
 * ключом сайта `plsk_…`, не браузер гостя.
 */
@ApiTags('integrations')
@Controller('integrations/site/card-code')
export class SiteCardCodeController {
  constructor(private readonly codes: SiteCardCodeService) {}

  @Post()
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Шесть цифр с карты гостя → участие для заказа с сайта',
    description:
      'Тот же поиск, что у кассы: код одноразовый, промахи считаются, участие оформляется.',
  })
  @ApiOkResponse({ description: 'membershipId, имя не целиком, баланс, заведение' })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED; RATE_LIMITED — слишком много неверных кодов',
  })
  @ApiNotFoundResponse({ description: 'Код неверен, погашен или истёк' })
  @ApiUnauthorizedResponse({ description: 'Ключ сайта не принят' })
  async resolve(
    @Body() body: unknown,
    @Headers('authorization') authorization?: string,
  ): Promise<SiteCardGuest> {
    const parsed = SiteCardCodeInput.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Ожидается { "code": "шесть цифр" }' },
      })
    }
    return this.codes.resolve(authorization, parsed.data.code, parsed.data.venue)
  }
}
