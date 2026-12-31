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
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { CreateSiteLinkInput, PollSiteLinkInput } from '@positive/contracts'
import type { SiteLinkCreated, SiteLinkPoll } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'
import { SiteLinkService } from '../identity/site-link.service'

/**
 * Сайт заведения заводит заявку «подключить карту к заказу» и опрашивает её. Зовёт сервер сайта
 * (edge-функция `bonus-code`) ключом `plsk_…`, не браузер гостя. docs/02, раздел 5.6.13.
 */
@ApiTags('integrations')
@Controller('integrations/site/link')
@Public()
export class SiteLinkController {
  constructor(private readonly links: SiteLinkService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Заявка на привязку: код для QR, секрет опроса, знак сверки',
    description: 'Живёт 5 минут. code — гостю (url), pollToken — только серверу сайта.',
  })
  @ApiOkResponse({ description: 'code, pollToken, mark, expiresAt, url, venue' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED' })
  @ApiUnauthorizedResponse({ description: 'Ключ сайта не принят' })
  @ApiTooManyRequestsResponse({ description: 'RATE_LIMITED — слишком много заявок с ключа' })
  @ApiServiceUnavailableResponse({ description: 'NOT_CONFIGURED — адрес карты гостя не задан' })
  async create(
    @Body() body: unknown,
    @Headers('authorization') authorization?: string,
  ): Promise<SiteLinkCreated> {
    const parsed = CreateSiteLinkInput.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Ожидается { "device": "pc" | "phone", "venue"?: "…" }',
        },
      })
    }
    return this.links.create(authorization, parsed.data)
  }

  @Post('poll')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Опрос заявки: ждём / подключена / отклонена / устарела',
    description: 'После «Подключить» — участие, имя не целиком и баланс. Секрет — в теле.',
  })
  @ApiOkResponse({ description: 'status, expiresAt, membershipId, name, points, venue' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED' })
  @ApiUnauthorizedResponse({ description: 'Ключ или секрет не подошли — один ответ на всё' })
  async poll(
    @Body() body: unknown,
    @Headers('authorization') authorization?: string,
  ): Promise<SiteLinkPoll> {
    const parsed = PollSiteLinkInput.safeParse(body)
    if (!parsed.success) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Ожидается { "pollToken": "…" }' },
      })
    }
    return this.links.poll(authorization, parsed.data.pollToken)
  }
}
