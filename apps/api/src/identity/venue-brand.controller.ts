import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
} from '@nestjs/common'
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { BrandImageKind } from '@positive/contracts'
import type { VenueShowcase } from '@positive/contracts'
import type { Response } from 'express'

import { Public } from '../common/tenant/public.decorator'
import { PrismaService } from '../core/prisma.service'

import { GuestVenuesService } from './guest-venues.service'

const YEAR_SECONDS = 365 * 24 * 60 * 60

/** Картинок в памяти: 60 × 70 КБ — до 4 МБ. Дальше вытесняется самая давняя. */
const KEPT = 60

interface Picture {
  readonly hash: string
  readonly type: string
  readonly bytes: Buffer
}

const NO_PICTURE = { error: { code: 'NOT_FOUND', message: 'Картинка не загружена' } }

/** `forever` — адрес указывает ровно на эту картинку и другой по нему не будет. */
const send = (response: Response, picture: Picture, forever: boolean): void => {
  response.setHeader('Content-Type', picture.type)
  response.setHeader(
    'Cache-Control',
    forever ? `public, max-age=${String(YEAR_SECONDS)}, immutable` : 'public, max-age=60',
  )
  // helmet запрещает чужим страницам показывать наши ответы; картинке это и нужно.
  response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
  response.end(picture.bytes)
}

/**
 * Картинки заведения. Публичные: это вывеска, её видно до входа. docs/02, раздел 5.6.14.
 *
 * В адресе номер версии (`?v=`), поэтому телефон хранит картинку год и больше не спрашивает.
 * Адрес без верного номера — короткий кэш: иначе старая картинка застряла бы навсегда.
 *
 * БАЙТЫ ДЕРЖИМ В ПАМЯТИ: маршрут открыт всем, а соединения с базой — общие с кассой.
 */
@ApiTags('guest')
@Controller('venues')
@Public()
export class VenueBrandController {
  private readonly kept = new Map<string, Picture>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly venues: GuestVenuesService,
  ) {}

  @Get('showcase')
  @ApiOperation({
    summary: 'Заведения для экрана входа',
    description: 'Только включившие показ в приложении: название и вывеска. Без токена.',
  })
  @ApiOkResponse({ description: 'До шести; с логотипом — первыми' })
  async showcase(): Promise<VenueShowcase> {
    return this.venues.showcase()
  }

  @Get(':tenantId/brand/:kind')
  @ApiOperation({ summary: 'Логотип или фото заведения' })
  @ApiOkResponse({ description: 'Сама картинка: PNG, JPEG или WebP' })
  @ApiNotFoundResponse({ description: 'Картинку не загружали' })
  async image(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('kind') kind: string,
    @Query('v') version: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    const parsed = BrandImageKind.safeParse(kind)
    const picture = parsed.success ? await this.picture(tenantId, parsed.data, version) : null

    if (picture === null) {
      throw new NotFoundException(NO_PICTURE)
    }

    send(response, picture, version === picture.hash)
  }

  /** Фото награды: адрес — по самому фото, поэтому кэш вечный. docs/02, раздел 5.17. */
  @Get(':tenantId/picture/:hash')
  @ApiOperation({ summary: 'Фото награды' })
  @ApiOkResponse({ description: 'Сама картинка: PNG, JPEG или WebP' })
  @ApiNotFoundResponse({ description: 'Такой картинки нет' })
  async catalogPicture(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('hash') hash: string,
    @Res() response: Response,
  ): Promise<void> {
    const key = `${tenantId}:${hash}`
    const kept = this.kept.get(key)
    const row =
      kept ??
      (await this.prisma.catalogPicture.findUnique({
        where: { tenantId_hash: { tenantId, hash } },
        select: { hash: true, type: true, bytes: true },
      }))

    if (row === null) {
      throw new NotFoundException(NO_PICTURE)
    }

    const picture = kept ?? { hash: row.hash, type: row.type, bytes: Buffer.from(row.bytes) }
    this.keep(key, picture)
    send(response, picture, true)
  }

  private keep(key: string, picture: Picture): void {
    this.kept.delete(key)
    this.kept.set(key, picture)
    const [oldest] = this.kept.keys()
    if (this.kept.size > KEPT && oldest !== undefined) {
      this.kept.delete(oldest)
    }
  }

  /** Номер версии совпал с тем, что в памяти, — в базу не ходим вовсе; иначе сверяем номер. */
  private async picture(
    tenantId: string,
    kind: BrandImageKind,
    version: string | undefined,
  ): Promise<Picture | null> {
    const key = `${tenantId}:${kind}`
    const kept = this.kept.get(key)

    if (kept !== undefined && kept.hash === version) {
      return kept
    }

    const row = await this.prisma.tenantBrand.findUnique({
      where: { tenantId },
      select: { logoHash: true, coverHash: true },
    })
    const hash = (kind === 'logo' ? row?.logoHash : row?.coverHash) ?? null

    if (hash === null) {
      this.kept.delete(key)
      return null
    }
    if (kept?.hash === hash) {
      return kept
    }

    const loaded = await this.load(tenantId, kind)
    if (loaded !== null) {
      this.keep(key, loaded)
    }

    return loaded
  }

  /** Читаем только запрошенную картинку: вторая может быть в три раза тяжелее. */
  private async load(tenantId: string, kind: BrandImageKind): Promise<Picture | null> {
    const where = { tenantId }
    const [bytes, type, hash] =
      kind === 'logo'
        ? await this.prisma.tenantBrand
            .findUnique({ where, select: { logo: true, logoType: true, logoHash: true } })
            .then((row) => [row?.logo, row?.logoType, row?.logoHash] as const)
        : await this.prisma.tenantBrand
            .findUnique({ where, select: { cover: true, coverType: true, coverHash: true } })
            .then((row) => [row?.cover, row?.coverType, row?.coverHash] as const)

    return bytes == null || type == null || hash == null
      ? null
      : { bytes: Buffer.from(bytes), type, hash }
  }
}
