import {
  BadRequestException,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import { AndroidApp, type AppReleaseResponse, type WebReleaseResponse } from '@positive/contracts'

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

  /**
   * `*`: номер сборки и публичная ссылка — не секрет, а спрашивает их ещё и страница скачивания
   * get.pro-positive.com/bonusok, когда GitHub упёрся в лимит на адрес. В `CORS_ORIGINS` её
   * не вписываем: там домены, которым открыт весь API.
   */
  @Get(':app')
  @Header('Access-Control-Allow-Origin', '*')
  @ApiOperation({ summary: 'Номер последней сборки APK и ссылка на файл' })
  @ApiOkResponse({ description: '{ app, build, apkUrl }' })
  @ApiBadRequestResponse({ description: 'Приложение не из guest, owner, cashier' })
  @ApiNotFoundResponse({
    description: 'RELEASE_NOT_FOUND — сборку не публиковали или GitHub сейчас не ответил',
  })
  async latest(@Param('app') app: string): Promise<AppReleaseResponse> {
    return found(await this.releases.latest(knownApp(app)))
  }

  @Get(':app/web')
  @ApiOperation({ summary: 'Последняя веб-сборка: экраны, которые ставятся без APK' })
  @ApiOkResponse({ description: '{ app, build, shell, sha256, signature, url }' })
  @ApiBadRequestResponse({ description: 'Приложение не из guest, owner, cashier' })
  @ApiNotFoundResponse({
    description: 'RELEASE_NOT_FOUND — сборку не публиковали или GitHub сейчас не ответил',
  })
  async latestWeb(@Param('app') app: string): Promise<WebReleaseResponse> {
    return found(await this.releases.latestWeb(knownApp(app)))
  }
}

function knownApp(app: string): AndroidApp {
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

  return parsed.data
}

function found<T>(release: T | null): T {
  if (release === null) {
    throw new NotFoundException(RELEASE_NOT_FOUND)
  }

  return release
}
