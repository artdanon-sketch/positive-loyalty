import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { GuestSurveySettings, SurveyAnswerInput, SurveyLocale } from '@positive/contracts'
import type { GuestSurvey, GuestSurveys } from '@positive/contracts'
import { z } from 'zod'

import { Public } from '../common/tenant/public.decorator'

import { GuestSurveysService } from './guest-surveys.service'
import { GuestGuard } from './guest.guard'

/** Язык экрана; незнакомый — как если бы его не прислали. */
const screenOf = (locale: unknown): SurveyLocale | null =>
  SurveyLocale.safeParse(locale).data ?? null

const surveyId = (id: string): string => {
  if (!z.uuid().safeParse(id).success) {
    throw new NotFoundException({ error: { code: 'NOT_FOUND', message: 'Опрос не найден' } })
  }
  return id
}

const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw new BadRequestException({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Такого ответа у вопроса нет',
        details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
      },
    })
  }
  return parsed.data
}

/** Опросы на карте гостя. docs/02, раздел 5.22. */
@ApiTags('guest')
@Controller('guest/surveys')
@Public()
@UseGuards(GuestGuard)
@ApiUnauthorizedResponse({ description: 'Нет гостевого токена' })
export class GuestSurveysController {
  constructor(private readonly surveys: GuestSurveysService) {}

  @Get()
  @ApiOperation({ summary: 'Опросы, которые гость может пройти сейчас' })
  @ApiOkResponse({ description: 'Не больше трёх, свежие приглашения первыми' })
  async list(@Query('locale') locale: unknown): Promise<GuestSurveys> {
    return this.surveys.list(screenOf(locale))
  }

  @Get('settings')
  @ApiOperation({ summary: 'Присылать ли гостю опросы' })
  @ApiOkResponse({ description: 'surveys: false — просил не присылать' })
  async settings(): Promise<GuestSurveySettings> {
    return this.surveys.settings()
  }

  @Put('settings')
  @HttpCode(200)
  @ApiOperation({ summary: '«Больше не присылать опросы» и обратно — во всех заведениях сразу' })
  @ApiOkResponse({ description: 'Сохранённая настройка' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED — surveys не true/false' })
  async save(@Body() body: unknown): Promise<GuestSurveySettings> {
    return this.surveys.save(parse(GuestSurveySettings, body))
  }

  @Get(':id')
  @ApiOperation({ summary: 'Один опрос — по ссылке из уведомления' })
  @ApiOkResponse({ description: 'Текущий вопрос или чем опрос закончился' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND — опроса нет или гостя в него не звали' })
  async one(@Param('id') id: string, @Query('locale') locale: unknown): Promise<GuestSurvey> {
    return this.surveys.one(surveyId(id), screenOf(locale))
  }

  @Post(':id/answer')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Ответить на текущий вопрос',
    description: 'Повтор и ответ на прошлый вопрос ничего не пишут: outcome = STALE.',
  })
  @ApiOkResponse({ description: 'Следующий вопрос или конец опроса с подарком' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED — такого ответа у вопроса нет' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND — опроса нет или гостя в него не звали' })
  async answer(
    @Param('id') id: string,
    @Query('locale') locale: unknown,
    @Body() body: unknown,
  ): Promise<GuestSurvey> {
    return this.surveys.answer(surveyId(id), parse(SurveyAnswerInput, body), screenOf(locale))
  }

  @Post(':id/decline')
  @HttpCode(200)
  @ApiOperation({ summary: '«Не хочу отвечать»: место на подарок возвращается сразу' })
  @ApiOkResponse({ description: 'outcome = DECLINED; уже пройденный — DONE' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND — опроса нет или гостя в него не звали' })
  async decline(@Param('id') id: string, @Query('locale') locale: unknown): Promise<GuestSurvey> {
    return this.surveys.decline(surveyId(id), screenOf(locale))
  }
}
