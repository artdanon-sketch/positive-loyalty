import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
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
import { VisitCardSettings, VisitServiceInput } from '@positive/contracts'
import type { AdminVisitCard, VisitActivity, VisitService } from '@positive/contracts'
import type { ZodType } from 'zod'

import { Roles } from '../common/tenant/roles.decorator'

import { AdminVisitCardService } from './visit-card.service'

const parse = <T>(schema: ZodType<T>, body: unknown): T => {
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

/** Карточка посещений в бэк-офисе: настройки, услуги, кто копит. docs/02, раздел 3.13. */
@ApiTags('admin')
@Controller('admin/visit-card')
@Roles('MANAGER', 'OWNER')
@ApiForbiddenResponse({ description: 'Кассиру бэк-офис закрыт; менять может только владелец' })
export class VisitCardController {
  constructor(private readonly visits: AdminVisitCardService) {}

  @Get()
  @ApiOperation({ summary: 'Настройки карточки и все услуги, вместе с выключенными' })
  @ApiOkResponse({ description: 'card: null — карточку ещё не включали' })
  async card(): Promise<AdminVisitCard> {
    return this.visits.card()
  }

  @Get('activity')
  @ApiOperation({ summary: 'Кто копит, последние отметки и подарки' })
  @ApiOkResponse({ description: 'Списки ограничены, числа — нет' })
  async activity(): Promise<VisitActivity> {
    return this.visits.activity()
  }

  @Put()
  @Roles('OWNER')
  @HttpCode(200)
  @ApiOperation({ summary: 'Включить или изменить карточку' })
  @ApiOkResponse({ description: 'Сохранённые настройки' })
  @ApiBadRequestResponse({ description: 'Порог вне 2–50 или неизвестный способ счёта' })
  @ApiConflictResponse({
    description: 'VISIT_CARD_HAS_POINTS — у гостей баллы, спрятать их нельзя',
  })
  async save(@Body() body: unknown): Promise<AdminVisitCard> {
    return this.visits.save(parse(VisitCardSettings, body))
  }

  @Post('services')
  @Roles('OWNER')
  @ApiOperation({ summary: 'Добавить услугу' })
  @ApiBadRequestResponse({ description: 'Нет английского названия, повтор варианта, больше 200' })
  async create(@Body() body: unknown): Promise<VisitService> {
    return this.visits.create(parse(VisitServiceInput, body))
  }

  @Put('services/:id')
  @Roles('OWNER')
  @HttpCode(200)
  @ApiOperation({ summary: 'Изменить услугу; прошлые отметки остаются как были' })
  @ApiOkResponse({ description: 'Сохранённая услуга' })
  @ApiNotFoundResponse({ description: 'Нет такой услуги' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<VisitService> {
    return this.visits.update(id, parse(VisitServiceInput, body))
  }
}
