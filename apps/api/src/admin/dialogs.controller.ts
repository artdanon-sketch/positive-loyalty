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
  Query,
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
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger'
import {
  AdminDialogsQuery,
  DialogMessagesQuery,
  IdempotencyKeyHeader,
  ReadDialogInput,
  SendDialogMessageInput,
} from '@positive/contracts'
import type {
  AdminDialogsList,
  AdminDialogsUnread,
  AdminDialogThread,
  DialogDone,
} from '@positive/contracts'
import type { z } from 'zod'

import { Roles } from '../common/tenant/roles.decorator'
import { DialogsService } from './dialogs.service'

const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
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
 * Переписка с гостями. docs/02, раздел 5.15.1.
 *
 * Менеджер и владелец — как отзывы и обращения. Кассиру нет: писать гостю от имени
 * заведения и читать, что гости пишут о кассирах, — не его работа.
 */
@ApiTags('admin')
@Controller('admin/dialogs')
@Roles('MANAGER', 'OWNER')
export class DialogsController {
  constructor(private readonly dialogs: DialogsService) {}

  @Get()
  @ApiOperation({ summary: 'Переписки заведения — свежие сверху' })
  @ApiOkResponse({ description: 'waiting — сколько ждут ответа по всему заведению' })
  @ApiBadRequestResponse({ description: 'Неизвестный фильтр, страница больше ста' })
  @ApiForbiddenResponse({ description: 'Кассиру переписка не показывается' })
  async list(@Query() query: Record<string, unknown>): Promise<AdminDialogsList> {
    return this.dialogs.list(parse(AdminDialogsQuery, query))
  }

  @Get('unread')
  @ApiOperation({ summary: 'Сколько переписок с непрочитанным — для счётчика в меню' })
  @ApiOkResponse({ description: 'Число переписок, а не сообщений' })
  @ApiForbiddenResponse({ description: 'Кассиру переписка не показывается' })
  async unread(): Promise<AdminDialogsUnread> {
    return this.dialogs.unread()
  }

  @Get(':guestId')
  @ApiOperation({ summary: 'Переписка с гостем и то, куда дойдёт сообщение' })
  @ApiOkResponse({ description: 'reach.refusal — почему написать нельзя' })
  @ApiNotFoundResponse({ description: 'Гость не участвует в программе этого заведения' })
  async thread(
    @Param('guestId', ParseUUIDPipe) guestId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<AdminDialogThread> {
    return this.dialogs.thread(guestId, parse(DialogMessagesQuery, query).before)
  }

  @Post(':guestId/messages')
  @HttpCode(200)
  @ApiOperation({ summary: 'Написать гостю: Telegram и приложение' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Один ключ на одно нажатие' })
  @ApiOkResponse({ description: 'Переписка; у сообщения — куда дошло или почему нет' })
  @ApiBadRequestResponse({ description: 'Пусто, длиннее тысячи знаков или нет ключа повтора' })
  @ApiForbiddenResponse({ description: 'Кассиру писать гостям нельзя' })
  @ApiNotFoundResponse({ description: 'Гость не участвует в программе этого заведения' })
  @ApiConflictResponse({
    description:
      'DIALOG_STOPPED — гость отказался; DIALOG_NO_APP; DIALOG_GUEST_LEFT; IDEMPOTENCY_KEY_REUSED',
  })
  @ApiTooManyRequestsResponse({ description: 'DIALOG_UNANSWERED_LIMIT — пять подряд без ответа' })
  async send(
    @Param('guestId', ParseUUIDPipe) guestId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: unknown,
  ): Promise<AdminDialogThread> {
    const key = IdempotencyKeyHeader.safeParse(idempotencyKey)

    if (!key.success) {
      throw new BadRequestException({
        error: {
          code: 'IDEMPOTENCY_KEY_REQUIRED',
          message:
            'Нужен заголовок Idempotency-Key: без него повтор нажатия отправил бы сообщение дважды',
        },
      })
    }

    return this.dialogs.send(guestId, parse(SendDialogMessageInput, body), key.data)
  }

  @Post(':guestId/read')
  @HttpCode(200)
  @ApiOperation({ summary: 'Прочитано командой до указанного сообщения' })
  @ApiOkResponse({ description: 'Отмечено' })
  async read(
    @Param('guestId', ParseUUIDPipe) guestId: string,
    @Body() body: unknown,
  ): Promise<DialogDone> {
    await this.dialogs.read(guestId, parse(ReadDialogInput, body).upTo)
    return { ok: true }
  }
}
