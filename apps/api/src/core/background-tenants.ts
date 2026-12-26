import type { Logger } from '@nestjs/common'

import type { PrismaService } from './prisma.service'

/** Фоновые задачи, которые идут по всем заведениям. Условия — в функции базы. */
export type BackgroundJob =
  'BROADCASTS' | 'AUTOMATIONS' | 'POINTS_EXPIRY' | 'STAFF_REWARDS' | 'VENUE_BOTS' | 'SURVEYS'

/**
 * Заведения, у которых есть работа для этой задачи. docs/02, раздел 5.4.2.
 *
 * ФОНОВОЙ ЗАДАЧЕ НЕЛЬЗЯ ИСКАТЬ РАБОТУ ПРОСТЫМ ЗАПРОСОМ. В бою API ходит в базу ролью
 * positive_app: без контура заведения политики отдают ноль строк, и задача молча не
 * делает ничего. Функция возвращает одни идентификаторы, дальше — `forTenant` каждого.
 */
export const backgroundTenants = async (
  prisma: PrismaService,
  job: BackgroundJob,
  now: Date = new Date(),
): Promise<string[]> => {
  const rows = await prisma.$queryRaw<Array<{ tenantId: string }>>`
    SELECT "tenantId" FROM background_tenants(${job}::text, ${now}::timestamptz)
  `
  return rows.map((row) => row.tenantId)
}

/**
 * Пройти по заведениям с работой. Ошибка одного не останавливает остальные: задача,
 * упавшая на первом заведении, иначе молча не дошла бы до второго.
 */
export const forEachBackgroundTenant = async (
  prisma: PrismaService,
  logger: Logger,
  job: BackgroundJob,
  now: Date,
  work: (tenantId: string) => Promise<void>,
): Promise<void> => {
  for (const tenantId of await backgroundTenants(prisma, job, now)) {
    try {
      await work(tenantId)
    } catch (error) {
      logger.warn(
        `${job}: заведение ${tenantId} пропущено: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
}
