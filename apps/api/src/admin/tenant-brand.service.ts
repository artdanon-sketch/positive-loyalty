import { createHash } from 'node:crypto'

import { BadRequestException, Injectable } from '@nestjs/common'
import { BRAND_IMAGE_MAX_BYTES } from '@positive/contracts'
import type { BrandImageKind, UploadBrandImageInput, VenueBrand } from '@positive/contracts'

import { TenantContext } from '../common/tenant/tenant-context'
import { AuditService, type AuditActorType } from '../core/audit.service'
import { PrismaService } from '../core/prisma.service'
import { BRAND_SELECT, imageType, toVenueBrand } from '../core/venue-brand'
import type { Prisma } from '../generated/prisma/client'

/** Вывеска заведения. Почему отдельная таблица — миграция 20261217120000. */
@Injectable()
export class TenantBrandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(): Promise<VenueBrand> {
    const { tenantId } = TenantContext.getOrThrow()

    return toVenueBrand(
      await this.prisma.tenantBrand.findUnique({ where: { tenantId }, select: BRAND_SELECT }),
    )
  }

  async setColor(color: string | null): Promise<VenueBrand> {
    return this.save({ color: color?.toLowerCase() ?? null }, 'color')
  }

  /** null — убрать картинку. Цвет при этом остаётся: он мог быть выбран отдельно. */
  async setImage(kind: BrandImageKind, input: UploadBrandImageInput | null): Promise<VenueBrand> {
    if (input === null) {
      return this.save(
        kind === 'logo'
          ? { logo: null, logoType: null, logoHash: null, logoEdge: null }
          : { cover: null, coverType: null, coverHash: null },
        kind,
      )
    }

    const bytes = Uint8Array.from(Buffer.from(input.data, 'base64'))
    const type = imageType(bytes)

    if (type === null || bytes.length > BRAND_IMAGE_MAX_BYTES) {
      throw new BadRequestException({
        error: {
          code: 'BRAND_IMAGE_INVALID',
          message: 'Нужна картинка PNG, JPEG или WebP не больше 70 КБ',
        },
      })
    }

    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12)

    return this.save(
      kind === 'logo'
        ? {
            logo: bytes,
            logoType: type,
            logoHash: hash,
            logoEdge: input.edge ?? 'TILE',
            ...(input.color === undefined ? {} : { color: input.color.toLowerCase() }),
          }
        : { cover: bytes, coverType: type, coverHash: hash },
      kind,
    )
  }

  private async save(
    data: Omit<Prisma.TenantBrandUncheckedCreateInput, 'tenantId'>,
    what: BrandImageKind | 'color',
  ): Promise<VenueBrand> {
    const { tenantId, actorId, role } = TenantContext.getOrThrow()

    const row = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.tenantBrand.upsert({
        where: { tenantId },
        create: { tenantId, ...data },
        update: data,
        select: BRAND_SELECT,
      }),
    )

    await this.audit.write({
      action: 'TENANT_BRAND_CHANGED',
      actorType: (role ?? 'OWNER') as AuditActorType,
      actorId,
      tenantId,
      entityType: 'TenantBrand',
      entityId: tenantId,
      // Сами картинки в журнал не кладём: хватит «что меняли» и номера версии.
      newValue: { what, color: row.color, logo: row.logoHash, cover: row.coverHash },
    })

    return toVenueBrand(row)
  }
}
