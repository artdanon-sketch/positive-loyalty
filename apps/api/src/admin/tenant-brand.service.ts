import { Injectable } from '@nestjs/common'
import type {
  BrandImageKind,
  UploadBrandImageInput,
  VenueBrand,
  VenuePlace,
  VenuePlaceInput,
} from '@positive/contracts'

import { TenantContext } from '../common/tenant/tenant-context'
import { AuditService, type AuditActorType } from '../core/audit.service'
import { PrismaService } from '../core/prisma.service'
import { toVenuePlace } from '../core/venue-place'
import { BRAND_SELECT, toVenueBrand } from '../core/venue-brand'
import type { Prisma } from '../generated/prisma/client'

import { readImage } from './uploaded-image'

const PLACE_SELECT = { category: true, lat: true, lng: true } as const

/** Вывеска заведения. Почему отдельная таблица — миграция 20261217140000. */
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

  async place(): Promise<VenuePlace> {
    const { tenantId } = TenantContext.getOrThrow()

    return toVenuePlace(
      await this.prisma.tenantBrand.findUnique({ where: { tenantId }, select: PLACE_SELECT }),
    )
  }

  async setPlace({ category, point }: VenuePlaceInput): Promise<VenuePlace> {
    await this.save({ category, lat: point?.lat ?? null, lng: point?.lng ?? null }, 'place')

    return { category, point }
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

    const { bytes, type, hash } = readImage(input.data)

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
    what: BrandImageKind | 'color' | 'place',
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
