import { BadRequestException, Controller, Get, NotFoundException, Param } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import { AndroidApp, type AppReleaseResponse } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { AppReleasesService } from './app-releases.service'

const RELEASE_NOT_FOUND = {
  error: { code: 'RELEASE_NOT_FOUND', message: 'Сборка этого приложения не опубликована' },
}

/**
 * Последняя сборка приложения для Android — для плашки «Доступна новая версия».
 *
 * Публичный: о новой версии узнают и до входа, а на экране входа токена ещё нет.
 * Данных заведений тут нет — только номер сборки и публичная ссылка на файл.
 */
@ApiTags('app-releases')
@Controller('app-releases')
@Public()
export class AppReleasesController {
  constructor(private readonly releases: AppReleasesService) {}

  @Get(':app')
  @ApiOperation({ summary: 'Номер последней сборки APK и ссылка на файл' })
  @ApiOkResponse({ description: '{ app, build, apkUrl }' })
  @ApiBadRequestResponse({ description: 'Приложение не из guest, owner, cashier' })
  @ApiNotFoundResponse({
    description: 'RELEASE_NOT_FOUND — сборку не публиковали или GitHub сейчас не ответил',
  })
  async latest(@Param('app') app: string): Promise<AppReleaseResponse> {
    const parsed = AndroidApp.safeParse(app)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Неизвестное приложение',
          details: { fields: ['app'] },
        },
      })
    }

    const release = await this.releases.latest(parsed.data)

    if (release === null) {
      throw new NotFoundException(RELEASE_NOT_FOUND)
    }

    return release
  }
}
