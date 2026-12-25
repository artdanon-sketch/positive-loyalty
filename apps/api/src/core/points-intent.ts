import { Logger } from '@nestjs/common'
import type { PointsIntent } from '@positive/contracts'

import type { PrismaService } from './prisma.service'

const logger = new Logger('PointsIntent')

/**
 * Сколько действует «Коплю / Трачу». Владелец 26.12.2026: вопрос задаётся, «только когда они
 * показывают кюар» — значит, и ответ на этот визит, а не навсегда. Час — от «открыл код за
 * столиком» до «кассир прочёл», с запасом.
 */
export const POINTS_INTENT_TTL_MS = 60 * 60_000

/** Выбор, который ещё в силе. Прошёл час, или времени нет (выбран до 26.12.2026) — не выбирал. */
export const activePointsIntent = (
  guest: { readonly pointsIntent: PointsIntent | null; readonly pointsIntentAt: Date | null },
  now = Date.now(),
): PointsIntent | null =>
  guest.pointsIntentAt !== null && now - guest.pointsIntentAt.getTime() < POINTS_INTENT_TTL_MS
    ? guest.pointsIntent
    : null

/**
 * Чек проведён — выбор отработал: следующий чек начинается с «Коплю».
 *
 * СБОЙ ЧЕКА НЕ РОНЯЕТ: баллы уже в журнале, а выбор через час погаснет сам.
 *
 * `chosenBefore` — чек, дошедший с опозданием, не стирает выбор, сделанный после него.
 */
export async function spendPointsIntent(
  prisma: PrismaService,
  tenantId: string,
  guestId: string,
  chosenBefore = new Date(),
): Promise<void> {
  try {
    await prisma.forTenant(tenantId, async (tx) =>
      tx.guest.updateMany({
        where: { id: guestId, pointsIntentAt: { lte: chosenBefore } },
        data: { pointsIntent: null, pointsIntentAt: null },
      }),
    )
  } catch (error) {
    logger.warn(`Выбор гостя не сброшен, погаснет сам: ${(error as Error).name}`)
  }
}
