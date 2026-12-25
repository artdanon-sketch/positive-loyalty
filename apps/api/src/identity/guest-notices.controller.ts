import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Put,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { GuestNoticeSettings } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { currentGuestId } from './current-guest'
import { GuestGuard } from './guest.guard'
import { PointsNoticeService } from './points-notice.service'

/**
 * Личные сообщения о баллах и подарках: включить и выключить. docs/02, раздел 5.6.15.
 *
 * ОТДЕЛЬНО ОТ `GET /guest/me`: его ответ строгий, и новое поле уронило бы прежние сборки APK.
 */
@ApiTags('guest')
@Controller('guest/me/notices')
@Public()
@UseGuards(GuestGuard)
export class GuestNoticesController {
  constructor(private readonly notices: PointsNoticeService) {}

  @Get()
  @ApiOperation({ summary: 'Слать ли гостю сообщения о баллах и подарках' })
  @ApiOkResponse({ description: 'Настройка гостя' })
  @ApiUnauthorizedResponse({ description: 'Нет гостевого токена' })
  async read(): Promise<GuestNoticeSettings> {
    return this.notices.settings(currentGuestId())
  }

  @Put()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Включить или выключить сообщения о баллах и подарках',
    description: 'На новости заказа, рассылки и переписку с заведением не влияет.',
  })
  @ApiOkResponse({ description: 'Сохранённая настройка' })
  @ApiBadRequestResponse({ description: 'Нет поля points или оно не true/false' })
  @ApiUnauthorizedResponse({ description: 'Нет гостевого токена' })
  async save(@Body() body: unknown): Promise<GuestNoticeSettings> {
    const parsed = GuestNoticeSettings.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Включить или выключить сообщения — других вариантов нет',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.notices.saveSettings(currentGuestId(), parsed.data)
  }
}
