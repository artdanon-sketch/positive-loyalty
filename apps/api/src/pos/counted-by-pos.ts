import { ConflictException } from '@nestjs/common'
import { RECEIPT_REF_TYPES } from '@positive/contracts'
import type { CashierRules, ProgramConfig } from '@positive/contracts'

import { TenantContext } from '../common/tenant/tenant-context'
import { isPosLinked } from '../core/pos-link'
import type { Prisma } from '../generated/prisma/client'

/**
 * Один чек — одни баллы, даже когда программ две. docs/02, раздел 3.3.
 *
 * Ключ идемпотентности — номер чека, а у кассы POSitive и у программы кассира он
 * свой: POSitive шлёт идентификатор своего чека, здесь его набирают или выдумывают.
 * Чек, проведённый в обеих, давал гостю баллы дважды, и журнал этого не видел.
 *
 * ПОЭТОМУ, ГДЕ ЕСТЬ КАССА POSITIVE, НАЧИСЛЯЕТ ОНА ОДНА. Программа кассира там —
 * посмотреть гостя и выдать подарок. Запасной путь владелец включает сам
 * (`manualAlongsidePos`), и в нём чек, уже посчитанный кассой, узнаётся по гостю и
 * сумме. Обратного — сначала здесь, потом на кассе — запасной путь не ловит: касса
 * к этому моменту взяла деньги, и отказать ей или промолчать о второй паре баллов
 * одинаково плохо; поэтому он и выключен, пока касса работает.
 */

/** Чек пробивают и «на всякий случай» повторяют сразу, а не назавтра. */
const TWIN_WINDOW_HOURS = 6

const refuse = (code: string, message: string): ConflictException =>
  new ConflictException({ error: { code, message } })

/** Баллы за чеки ведёт касса, и запасной путь не включён. */
export const posCountsReceipts = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
  rules: CashierRules,
): Promise<boolean> => !rules.manualAlongsidePos && (await isPosLinked(tx, tenantId))

export const assertNotCountedByPos = async (
  tx: Prisma.TransactionClient,
  config: ProgramConfig,
  sale: { readonly membershipId: string; readonly amount: number },
): Promise<void> => {
  const { tenantId, role } = TenantContext.getOrThrow()

  if (role === 'POS_LINK' || !(await isPosLinked(tx, tenantId))) {
    return
  }

  if (!config.cashierRules.manualAlongsidePos) {
    throw refuse(
      'POS_COUNTS_RECEIPTS',
      'Баллы здесь начисляет касса POSitive — проведите чек на ней. Если касса не работает, ' +
        'владелец включит запасной путь: «Настройки» → «Программа лояльности»',
    )
  }

  // Сумма чека — из предрасчёта кассы: в журнале лежит уже оплаченное деньгами.
  const sameSum = await tx.transactionPreview.findMany({
    where: {
      tenantId,
      membershipId: sale.membershipId,
      amount: sale.amount,
      committedAt: { gte: new Date(Date.now() - TWIN_WINDOW_HOURS * 60 * 60_000) },
    },
    select: { committedReceiptId: true },
  })
  const receipts = sameSum.flatMap((row) => row.committedReceiptId ?? [])

  if (receipts.length === 0) {
    return
  }

  const counted = await tx.ledgerEntry.findMany({
    where: {
      tenantId,
      // И чек команды: второй раз, руками, он стал бы обычной продажей с доплатой кассиру.
      refType: { in: [...RECEIPT_REF_TYPES] },
      refId: { in: receipts },
      type: 'EARN',
      source: 'POS_SYNC',
    },
    select: { id: true },
  })
  // Отменённый на кассе чек посчитанным не считается: его как раз и проводят заново.
  const reversed = await tx.ledgerEntry.count({
    where: { tenantId, reversalOfId: { in: counted.map((entry) => entry.id) } },
  })

  if (counted.length > reversed) {
    throw refuse(
      'RECEIPT_ALREADY_COUNTED',
      'Этот чек уже посчитан: касса POSitive только что провела гостю чек на ту же сумму. ' +
        'Второй раз не начисляем',
    )
  }
}
