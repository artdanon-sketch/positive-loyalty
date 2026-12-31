import { Logger } from '@nestjs/common'

import type { PrismaService } from '../core/prisma.service'
import { isUniqueViolation } from '../core/random-code'

const logger = new Logger('SiteEnroll')

/**
 * Гость, подключивший карту на сайте, — участник ВСЕХ заведений этого сайта (31.12.2026).
 *
 * Сайт thainuki.asia / kefir.asia — общий заказ двух кухонь на одном ключе. Карта приходит в заказ участием
 * одного заведения (кухня с бо́льшей суммой на момент подключения), а гость потом меняет корзину: был только
 * Кефир → остался только ThaiNuki. Касса ThaiNuki ищет гостя по этому участию через `membership_here`, и
 * если гость там не участник — 404 без оформления (касса карту не видела), запасной поиск по телефону у гостя
 * из Telegram или Google пуст. Итог: баллы молча не приходят, а сайт писал «баллы придут на карту».
 *
 * Поэтому при подключении на сайте оформляем участие во всех заведениях ключа — так же, как касса оформляет
 * гостя, показавшего карту. Сайт — одна витрина обоих заведений, гость заказывает у обоих.
 * Тест-страховка: `test/integration/site-link.integration-spec.ts` (обе кухни после подключения).
 *
 * Сбой оформления не роняет подключение: участие в кухне подключения уже есть, остальное — лучшее усилие.
 */
export async function enrollInSiteTenants(
  prisma: PrismaService,
  guestId: string,
  tenantIds: readonly string[],
): Promise<void> {
  for (const tenantId of tenantIds) {
    try {
      await prisma.forTenant(tenantId, async (tx) => {
        const found = await tx.membership.findFirst({
          where: { tenantId, guestId },
          select: { id: true },
        })
        if (found === null)
          await tx.membership.create({ data: { tenantId, guestId, source: 'ORGANIC' } })
      })
    } catch (error) {
      // Вторая вкладка оформила первой — участие есть, это и нужно.
      if (!isUniqueViolation(error)) {
        logger.warn(
          `Участие в заведении сайта не оформлено: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
  }
}
