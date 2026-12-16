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

/**
 * Картинки заведения. Публичные: это вывеска, её видно до входа. docs/02, раздел 5.6.14.
 *
 * В адресе номер версии (`?v=`), поэтому телефон хранит картинку год и больше не спрашивает.
 * Адрес без верного номера — короткий кэш: иначе старая картинка застряла бы навсегда.
 */
@ApiTags('guest')
@Controller('venues')
@Public()
export class VenueBrandController {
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
    const [bytes, type, hash] = parsed.success ? await this.load(tenantId, parsed.data) : []

    if (bytes == null || type == null) {
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Картинка не загружена' },
      })
    }

    response.setHeader('Content-Type', type)
    response.setHeader(
      'Cache-Control',
      version === hash
        ? `public, max-age=${String(YEAR_SECONDS)}, immutable`
        : 'public, max-age=60',
    )
    // helmet запрещает чужим страницам показывать наши ответы; картинке это и нужно.
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
    response.end(Buffer.from(bytes))
  }

  /** Читаем только запрошенную картинку: вторая может быть в три раза тяжелее. */
  private async load(tenantId: string, kind: BrandImageKind) {
    const where = { tenantId }

    if (kind === 'logo') {
      const row = await this.prisma.tenantBrand.findUnique({
        where,
        select: { logo: true, logoType: true, logoHash: true },
      })

      return [row?.logo, row?.logoType, row?.logoHash] as const
    }

    const row = await this.prisma.tenantBrand.findUnique({
      where,
      select: { cover: true, coverType: true, coverHash: true },
    })

    return [row?.cover, row?.coverType, row?.coverHash] as const
  }
}
