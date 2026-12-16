import { BadRequestException, Body, Controller, Delete, Get, Param, Put } from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import { BrandColorInput, BrandImageKind, UploadBrandImageInput } from '@positive/contracts'
import type { VenueBrand } from '@positive/contracts'
import type { ZodType } from 'zod'

import { Roles } from '../common/tenant/roles.decorator'

import { TenantBrandService } from './tenant-brand.service'

/** Логотип, фото и цвет заведения для приложения гостя. docs/02, раздел 5.6.14. */
@ApiTags('admin')
@Controller('admin/settings/brand')
@Roles('OWNER')
@ApiForbiddenResponse({ description: 'Только владелец' })
export class TenantBrandController {
  constructor(private readonly brand: TenantBrandService) {}

  @Get()
  @ApiOperation({ summary: 'Вывеска заведения: цвет и адреса картинок' })
  @ApiOkResponse({ description: 'Не загруженное — null' })
  async get(): Promise<VenueBrand> {
    return this.brand.get()
  }

  @Put('color')
  @ApiOperation({ summary: 'Цвет шапки; null — из общей палитры' })
  @ApiOkResponse({ description: 'Сохранено' })
  @ApiBadRequestResponse({ description: 'Цвет не вида #rrggbb' })
  async color(@Body() body: unknown): Promise<VenueBrand> {
    return this.brand.setColor(parse(BrandColorInput, body).color)
  }

  @Put('images/:kind')
  @ApiOperation({ summary: 'Загрузить логотип или фото' })
  @ApiOkResponse({ description: 'Сохранено; у адреса картинки новый номер версии' })
  @ApiBadRequestResponse({ description: 'Не PNG, JPEG или WebP либо больше 70 КБ' })
  async upload(@Param('kind') kind: string, @Body() body: unknown): Promise<VenueBrand> {
    return this.brand.setImage(parse(BrandImageKind, kind), parse(UploadBrandImageInput, body))
  }

  @Delete('images/:kind')
  @ApiOperation({ summary: 'Убрать логотип или фото' })
  @ApiOkResponse({ description: 'Убрано' })
  async remove(@Param('kind') kind: string): Promise<VenueBrand> {
    return this.brand.setImage(parse(BrandImageKind, kind), null)
  }
}

function parse<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value)

  if (!parsed.success) {
    throw new BadRequestException({
      error: {
        code: 'VALIDATION_FAILED',
        message: parsed.error.issues[0]?.message ?? 'Некорректный запрос',
      },
    })
  }

  return parsed.data
}
