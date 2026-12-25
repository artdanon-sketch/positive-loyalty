import { UnauthorizedException } from '@nestjs/common'

import { TenantContext } from '../common/tenant/tenant-context'
import type { OwnerSession } from '../core/owner-network'

/** Владелец — строка сотрудника. Токен без сотрудника сюда не подходит. */
export const currentOwner = (): OwnerSession => {
  const { tenantId, actorId, posOwnerId } = TenantContext.getOrThrow()
  if (actorId === null) {
    throw new UnauthorizedException({
      error: { code: 'UNAUTHORIZED', message: 'Нужен вход владельца' },
    })
  }
  return { tenantId, staffId: actorId, posOwnerId: posOwnerId ?? null }
}
