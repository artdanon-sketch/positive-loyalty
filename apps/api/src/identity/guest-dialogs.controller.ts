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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger'
import {
  DialogMessagesQuery,
  ReadDialogInput,
  SendGuestDialogMessageInput,
  StopDialogInput,
} from '@positive/contracts'
import type { DialogDone, GuestDialogs, GuestDialogThread } from '@positive/contracts'
import type { z } from 'zod'

import { Public } from '../common/tenant/public.decorator'

import { GuestDialogsService } from './guest-dialogs.service'
import { GuestGuard } from './guest.guard'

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

/** Переписки гостя с заведениями. docs/02, раздел 2.10.1. */
@ApiTags('guest')
@Controller('guest/dialogs')
@Public()
@UseGuards(GuestGuard)
export class GuestDialogsController {
  constructor(private readonly dialogs: GuestDialogsService) {}

  @Get()
  @ApiOperation({ summary: 'Мои переписки — свежие сверху, с числом непрочитанных' })
  @ApiOkResponse({ description: 'Переписки гостя со всеми заведениями' })
  async list(): Promise<GuestDialogs> {
    return this.dialogs.list()
  }

  @Get(':tenantId')
  @ApiOperation({ summary: 'Переписка с заведением: последние сообщения, старые сверху' })
  @ApiOkResponse({ description: 'Ещё не писали — пустая переписка' })
  @ApiNotFoundResponse({ description: 'Гость в этом заведении не участвует' })
  async thread(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query() query: Record<string, unknown>,
  ): Promise<GuestDialogThread> {
    return this.dialogs.thread(tenantId, parse(DialogMessagesQuery, query).before)
  }

  @Post(':tenantId/messages')
  @HttpCode(200)
  @ApiOperation({ summary: 'Написать заведению. Повтор с тем же ключом не задваивает' })
  @ApiOkResponse({ description: 'Переписка вместе с новым сообщением' })
  @ApiBadRequestResponse({ description: 'Пусто, длиннее тысячи знаков или нет ключа' })
  @ApiNotFoundResponse({ description: 'Гость в этом заведении не участвует' })
  @ApiTooManyRequestsResponse({ description: 'DIALOG_TOO_OFTEN — больше десяти за десять минут' })
  async send(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() body: unknown,
  ): Promise<GuestDialogThread> {
    return this.dialogs.send(tenantId, parse(SendGuestDialogMessageInput, body))
  }

  @Post(':tenantId/read')
  @HttpCode(200)
  @ApiOperation({ summary: 'Прочитано до указанного сообщения' })
  @ApiOkResponse({ description: 'Отмечено' })
  async read(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() body: unknown,
  ): Promise<DialogDone> {
    await this.dialogs.read(tenantId, parse(ReadDialogInput, body).upTo)
    return { ok: true }
  }

  @Post(':tenantId/stop')
  @HttpCode(200)
  @ApiOperation({ summary: 'Остановить переписку или вернуть её' })
  @ApiOkResponse({ description: 'После остановки заведение писать не может' })
  @ApiNotFoundResponse({ description: 'Переписки с этим заведением нет' })
  async stop(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() body: unknown,
  ): Promise<DialogDone> {
    await this.dialogs.setStopped(tenantId, parse(StopDialogInput, body).stopped)
    return { ok: true }
  }
}
