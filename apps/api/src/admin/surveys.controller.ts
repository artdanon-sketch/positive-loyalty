import {
  BadRequestException,
  Body,
  type CanActivate,
  Controller,
  Get,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'
import {
  CreateSurveyInput,
  ExtendSurveyInput,
  LaunchSurveyInput,
  SurveyAnswersQuery,
  SurveyPreviewInput,
  UpdateSurveyInput,
} from '@positive/contracts'
import type {
  AdminSurvey,
  AdminSurveysList,
  SurveyAnswersPage,
  SurveyFormOptions,
  SurveyPreview,
  SurveyResults,
  SurveyTestLink,
} from '@positive/contracts'
import type { z } from 'zod'

import { getEnv } from '../common/config/env'
import { Roles } from '../common/tenant/roles.decorator'
import { SurveyResultsService } from './survey-results.service'
import { SurveysService } from './surveys.service'

/** Раздел выключен (`SURVEYS_ENABLED=0`) — его нет: ни вкладки, ни маршрутов. */
@Injectable()
export class SurveysOpenGuard implements CanActivate {
  canActivate(): boolean {
    if (!getEnv().surveysEnabled) {
      throw new NotFoundException({ error: { code: 'NOT_FOUND', message: 'Раздела нет' } })
    }
    return true
  }
}

const parse = <T extends z.ZodType>(schema: T, body: unknown): z.infer<T> => {
  const parsed = schema.safeParse(body ?? {})
  if (!parsed.success) {
    const { issues } = parsed.error
    throw new BadRequestException({
      error: {
        code: 'VALIDATION_FAILED',
        message: issues[0]?.message ?? 'Некорректный запрос',
        details: { fields: issues.map((issue) => issue.path.join('.')) },
      },
    })
  }
  return parsed.data
}

/**
 * Опросы гостей. docs/02, раздел 5.22.
 *
 * МЕНЕДЖЕР ГОТОВИТ, ЗАПУСКАЕТ ВЛАДЕЛЕЦ (решение владельца 26.12.2026). Запуск обещает гостям
 * подарки от имени заведения, и отозвать его нельзя.
 */
@ApiTags('admin')
@Controller('admin/surveys')
@Roles('MANAGER', 'OWNER')
@UseGuards(SurveysOpenGuard)
@ApiForbiddenResponse({ description: 'Кассиру не показывается; запускает только владелец' })
@ApiNotFoundResponse({ description: 'Опрос чужой — или раздел выключен' })
export class SurveysController {
  constructor(
    private readonly surveys: SurveysService,
    private readonly answers: SurveyResultsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Опросы своих заведений, свежие сверху' })
  @ApiOkResponse({ description: 'Числа — только по своим заведениям' })
  async list(): Promise<AdminSurveysList> {
    return this.surveys.list()
  }

  @Get('options')
  @ApiOperation({ summary: 'Из чего собрать опрос: заведения и их сертификаты' })
  @ApiOkResponse({ description: 'И может ли спрашивающий запускать' })
  async options(): Promise<SurveyFormOptions> {
    return this.surveys.options()
  }

  @Post('preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'Сколько гостей получит опрос; гость двух заведений — один' })
  @ApiOkResponse({ description: 'И почему остальные — нет' })
  async preview(@Body() body: unknown): Promise<SurveyPreview> {
    return this.surveys.preview(parse(SurveyPreviewInput, body))
  }

  @Get(':id')
  @ApiOperation({ summary: 'Один опрос' })
  @ApiOkResponse({ description: 'Та же форма, что в списке' })
  async one(@Param('id', ParseUUIDPipe) id: string): Promise<AdminSurvey> {
    return this.surveys.one(id)
  }

  @Get(':id/results')
  @ApiOperation({ summary: 'Итоги по вопросам' })
  @ApiOkResponse({ description: 'Только ответы гостей своих заведений' })
  async results(@Param('id', ParseUUIDPipe) id: string): Promise<SurveyResults> {
    return this.answers.results(id)
  }

  @Get(':id/answers')
  @ApiOperation({ summary: 'Кто так ответил; свои ответы — словами гостя' })
  @ApiOkResponse({ description: 'Только гости своих заведений, свежие сверху' })
  async who(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: unknown,
  ): Promise<SurveyAnswersPage> {
    return this.answers.who(id, parse(SurveyAnswersQuery, query))
  }

  @Post()
  @ApiOperation({ summary: 'Сохранить черновик — можно недописанный' })
  @ApiBadRequestResponse({ description: 'Нет названия или заведения' })
  async create(@Body() body: unknown): Promise<AdminSurvey> {
    return this.surveys.create(parse(CreateSurveyInput, body))
  }

  @Put(':id')
  @ApiOperation({ summary: 'Переписать черновик' })
  @ApiConflictResponse({ description: 'SURVEY_CHANGED — его поправили или уже запустили' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<AdminSurvey> {
    return this.surveys.update(id, parse(UpdateSurveyInput, body))
  }

  @Post(':id/copy')
  @ApiOperation({ summary: 'Новый черновик с теми же вопросами' })
  async copy(@Param('id', ParseUUIDPipe) id: string): Promise<AdminSurvey> {
    return this.surveys.copy(id)
  }

  @Post(':id/test')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Ссылка «Отправить себе на пробу»',
    description: 'Бот пришлёт опрос тому, кто её откроет. В итоги проба не идёт, подарка нет.',
  })
  @ApiOkResponse({ description: 'Действует от часа до двух' })
  @ApiBadRequestResponse({ description: 'SURVEY_NOT_READY — вопросы не дописаны' })
  @ApiServiceUnavailableResponse({ description: 'TELEGRAM_OFF — бот не отвечает' })
  async test(@Param('id', ParseUUIDPipe) id: string): Promise<SurveyTestLink> {
    return this.surveys.test(id)
  }

  @Post(':id/launch')
  @HttpCode(200)
  @Roles('OWNER')
  @ApiOperation({
    summary: 'Запустить ту версию, которую владелец видел',
    description: 'Список гостей фиксируется здесь. Повтор возвращает уже запущенный опрос.',
  })
  @ApiBadRequestResponse({
    description: 'SURVEY_NOT_READY, SURVEY_NOBODY, CERTIFICATE_NOT_FOUND, CERTIFICATES_NOT_ENOUGH',
  })
  @ApiConflictResponse({ description: 'SURVEY_CHANGED — черновик поправили после показа' })
  async launch(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<AdminSurvey> {
    return this.surveys.launch(id, parse(LaunchSurveyInput, body).version)
  }

  @Post(':id/stop')
  @HttpCode(200)
  @Roles('OWNER')
  @ApiOperation({ summary: 'Остановить: новым не шлём, начавшие дописывают сутки' })
  async stop(@Param('id', ParseUUIDPipe) id: string): Promise<AdminSurvey> {
    return this.surveys.stop(id)
  }

  @Post(':id/extend')
  @HttpCode(200)
  @Roles('OWNER')
  @ApiOperation({ summary: 'Другой конец срока — единственное, что меняется после запуска' })
  @ApiBadRequestResponse({ description: 'Срок уже прошёл' })
  async extend(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<AdminSurvey> {
    return this.surveys.extend(id, parse(ExtendSurveyInput, body).endsAt)
  }
}
