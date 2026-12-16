import { createHash, randomBytes, randomInt } from 'node:crypto'

import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common'
import { TABLET_CODE_ALPHABET, TABLET_CODE_LENGTH } from '@positive/contracts'
import type {
  CreateTabletInput,
  CreateTabletResult,
  PairTabletInput,
  PairTabletResult,
  TabletRoster,
  TillTablet,
} from '@positive/contracts'

import { TenantContext } from '../common/tenant/tenant-context'
import { tabletDeviceId } from '../common/tenant/tablet-access'
import { AuditService, type AuditActorType } from '../core/audit.service'
import { PrismaService } from '../core/prisma.service'

import type { RequestMeta } from './auth.service'

/**
 * Планшеты программы кассира: подключить кодом, показать имена, отключить.
 * docs/02, раздел 1.4.4.
 *
 * КОД ЖИВЁТ ДЕСЯТЬ МИНУТ И СРАБАТЫВАЕТ ОДИН РАЗ. Восемь знаков из 31 — почти триллион
 * вариантов: за десять минут его не перебрать, а диктовать ещё можно. Обменивается
 * на ключ планшета из 32 случайных байт. В базе — только хеши обоих.
 *
 * САМ ПЛАНШЕТ НИЧЕГО НЕ МОЖЕТ. Ключ показывает название заведения и имена команды;
 * чтобы что-то сделать, нужен PIN человека, а попытки считает и блокирует тот же
 * счётчик, что и при входе по коду устройства (`AuthService`).
 *
 * ВЛАДЕЛЬЦА В СПИСКЕ НЕТ. Его четыре цифры на общем планшете открывали бы весь
 * бэк-офис; себе он открывает программу из бэк-офиса, без планшета.
 */

const PAIR_MINUTES = 10

export const hashTabletSecret = (value: string): string =>
  createHash('sha256').update(value).digest('hex')

const newCode = (): string =>
  Array.from(
    { length: TABLET_CODE_LENGTH },
    () => TABLET_CODE_ALPHABET[randomInt(TABLET_CODE_ALPHABET.length)],
  ).join('')

const tabletRevoked = (): UnauthorizedException =>
  new UnauthorizedException({
    error: {
      code: 'TABLET_REVOKED',
      message: 'Планшет отключён. Попросите владельца подключить его заново в «Команде»',
    },
  })

const codeInvalid = (): BadRequestException =>
  new BadRequestException({
    error: {
      code: 'TABLET_CODE_INVALID',
      message: 'Код не подошёл или устарел. Создайте новый в бэк-офисе, раздел «Команда»',
    },
  })

@Injectable()
export class TabletsService {
  private readonly logger = new Logger(TabletsService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<TillTablet[]> {
    const { tenantId } = TenantContext.getOrThrow()

    const rows = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.tillTablet.findMany({
        where: { tenantId, revokedAt: null, pairedAt: { not: null } },
        select: { id: true, label: true, pairedAt: true, lastSeenAt: true },
        orderBy: { pairedAt: 'asc' },
      }),
    )

    return rows.flatMap((row) =>
      row.pairedAt === null
        ? []
        : [
            {
              id: row.id,
              label: row.label,
              pairedAt: row.pairedAt.toISOString(),
              lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
            },
          ],
    )
  }

  async create(input: CreateTabletInput): Promise<CreateTabletResult> {
    const { tenantId, actorId, role } = TenantContext.getOrThrow()
    const code = newCode()
    const expiresAt = new Date(Date.now() + PAIR_MINUTES * 60_000)

    const row = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.tillTablet.create({
        data: {
          tenantId,
          label: input.label,
          pairCodeHash: hashTabletSecret(code),
          pairExpiresAt: expiresAt,
          createdBy: actorId,
        },
        select: { id: true },
      }),
    )

    await this.audit.write({
      action: 'TILL_TABLET_INVITED',
      actorType: (role ?? 'OWNER') as AuditActorType,
      actorId,
      tenantId,
      entityType: 'TillTablet',
      entityId: row.id,
      newValue: { label: input.label },
    })

    return { id: row.id, code, expiresAt: expiresAt.toISOString() }
  }

  /** Отключить: ключ, сессии и уже выданные токены этого планшета перестают работать сразу. */
  async revoke(id: string): Promise<void> {
    const { tenantId, actorId, role } = TenantContext.getOrThrow()
    const now = new Date()

    const revoked = await this.prisma.forTenant(tenantId, async (tx) => {
      const { count } = await tx.tillTablet.updateMany({
        where: { id, tenantId, revokedAt: null },
        data: { revokedAt: now },
      })
      if (count > 0) {
        await tx.session.updateMany({
          where: { tenantId, deviceId: tabletDeviceId(id), revokedAt: null },
          data: { revokedAt: now, revokedReason: 'DEVICE_REVOKED' },
        })
      }
      return count > 0
    })

    if (!revoked) {
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Планшет не найден или уже отключён' },
      })
    }

    await this.audit.write({
      action: 'TILL_TABLET_REVOKED',
      actorType: (role ?? 'OWNER') as AuditActorType,
      actorId,
      tenantId,
      entityType: 'TillTablet',
      entityId: id,
    })
  }

  /** Обменять одноразовый код на ключ. Двое с одним кодом: ключ получит первый. */
  async pair({ code, replaces }: PairTabletInput, meta: RequestMeta): Promise<PairTabletResult> {
    const codeHash = hashTabletSecret(code)
    const tenantId = await this.tenantOf(codeHash)

    if (tenantId === null) {
      this.logger.warn('Планшет не подключён: код неверен, использован или истёк')
      throw codeInvalid()
    }

    const tabletKey = randomBytes(32).toString('base64url')
    const now = new Date()

    const id = await this.prisma.forTenant(tenantId, async (tx) => {
      const found = await tx.tillTablet.findFirst({
        where: { tenantId, pairCodeHash: codeHash, revokedAt: null },
        select: { id: true },
      })
      if (found === null) {
        return null
      }
      // Условие — в самом UPDATE: второй обмен того же кода не найдёт строку.
      const { count } = await tx.tillTablet.updateMany({
        where: {
          id: found.id,
          tenantId,
          pairCodeHash: codeHash,
          pairExpiresAt: { gt: now },
          revokedAt: null,
        },
        data: {
          keyHash: hashTabletSecret(tabletKey),
          pairCodeHash: null,
          pairExpiresAt: null,
          pairedAt: now,
        },
      })
      if (count === 0) {
        return null
      }
      if (replaces !== undefined) {
        // Тот же планшет подключили заново: прежний ключ — этого заведения — больше не нужен.
        await tx.tillTablet.updateMany({
          where: { tenantId, keyHash: hashTabletSecret(replaces), revokedAt: null },
          data: { revokedAt: now },
        })
      }
      return found.id
    })

    if (id === null) {
      throw codeInvalid()
    }

    await this.audit.write({
      action: 'TILL_TABLET_PAIRED',
      actorType: 'SYSTEM',
      tenantId,
      entityType: 'TillTablet',
      entityId: id,
      ip: meta.ip,
      userAgent: meta.userAgent,
    })

    return { tabletKey }
  }

  /** Кто может войти с этого планшета. Без PIN человека в списке нет: нажать его было бы тупиком. */
  async roster(tabletKey: string): Promise<TabletRoster> {
    const tablet = await this.resolve(tabletKey)

    return this.prisma.forTenant(tablet.tenantId, async (tx) => {
      const [tenant, staff] = await Promise.all([
        tx.tenant.findFirstOrThrow({
          where: { id: tablet.tenantId },
          select: { brandName: true },
        }),
        tx.staff.findMany({
          where: {
            tenantId: tablet.tenantId,
            isActive: true,
            pinHash: { not: null },
            role: { in: ['CASHIER', 'MANAGER'] },
          },
          select: { id: true, displayName: true },
          orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
        }),
      ])

      return { venue: tenant.brandName, label: tablet.label, staff }
    })
  }

  /** Действующий планшет по его ключу; заодно отмечает, что он жив. */
  async resolve(tabletKey: string): Promise<{ id: string; tenantId: string; label: string }> {
    const keyHash = hashTabletSecret(tabletKey)
    const tenantId = await this.tenantOf(keyHash)

    if (tenantId === null) {
      throw tabletRevoked()
    }

    const row = await this.prisma.forTenant(tenantId, async (tx) => {
      const found = await tx.tillTablet.findFirst({
        where: { tenantId, keyHash, revokedAt: null },
        select: { id: true, label: true },
      })
      if (found !== null) {
        await tx.tillTablet.updateMany({
          where: { id: found.id, tenantId },
          data: { lastSeenAt: new Date() },
        })
      }
      return found
    })

    if (row === null) {
      throw tabletRevoked()
    }

    return { ...row, tenantId }
  }

  private async tenantOf(hash: string): Promise<string | null> {
    const rows = await this.prisma.$queryRaw<Array<{ tenantId: string | null }>>`
      SELECT auth_tenant_for_tablet(${hash}) AS "tenantId"
    `
    return rows[0]?.tenantId ?? null
  }
}
