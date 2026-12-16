import type { Prisma } from '../../generated/prisma/client'

/**
 * Планшет программы кассира в сессии и токене. docs/02, раздел 1.4.4.
 *
 * Сессия помнит планшет в общем поле `Session.deviceId`, токен — отдельным
 * притязанием `tabletId`: владелец отключил украденный планшет — уже выданный
 * восьмичасовой токен обязан умереть на следующем же запросе, а не к утру.
 */
const PREFIX = 'tablet:'

export const tabletDeviceId = (tabletId: string): string => `${PREFIX}${tabletId}`

/** Планшет сессии или null, если вход был с другого устройства. */
export const tabletOfDevice = (deviceId: string | null): string | null =>
  deviceId?.startsWith(PREFIX) === true ? deviceId.slice(PREFIX.length) : null

/** Планшет этого же заведения, который владелец не отключил. */
export const liveTablet = (tabletId: string): Prisma.TenantWhereInput => ({
  tillTablets: { some: { id: tabletId, revokedAt: null } },
})
