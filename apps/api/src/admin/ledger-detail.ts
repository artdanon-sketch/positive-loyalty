import type { AdminLedgerEntry } from '@positive/contracts'
import { isReceiptRef, LedgerRefType, RECEIPT_REF_TYPES } from '@positive/contracts'

import type { LedgerEntry, Prisma } from '../generated/prisma/client'
import { kindOf } from '../identity/history-kind'

/**
 * Подробности строк журнала «Операции» — по `detail=1`. Круг 2, В2 и В3.
 *
 * Журнал показывал тип записи как есть: возврат — «Компенсация», приветственные,
 * награда за друга и доля — все «Подарок», подарок за баллы — «Списание», вместо
 * гостя ничего, вместо чека — UUID. Смысл записи разбирает тот же `historyKind`,
 * что историю гостя: двух разборов, которые разъедутся, быть не должно.
 *
 * НОМЕР ЧЕКА. В журнале лежит идентификатор чека кассы (`refId`), а номер,
 * который видит кассир (у POSitive — номер заказа), касса присылает только в
 * предрасчёт: `TransactionPreview.receiptNumber`, связанный с чеком через
 * `committedReceiptId`. Чеки, пришедшие вебхуком без предрасчёта, номера не имеют.
 *
 * Четыре запроса на страницу (до 100 строк), каждый по индексу, а не по строке.
 */

type LedgerRow = Pick<
  LedgerEntry,
  'id' | 'type' | 'refType' | 'refId' | 'idempotencyKey' | 'guestId' | 'reversalOfId'
>

type Detail = Required<Pick<AdminLedgerEntry, 'kind' | 'note' | 'guestName' | 'receiptNumber'>> &
  Pick<AdminLedgerEntry, 'teamTest'>

/** Незнакомый `refType` в журнале — не повод уронить страницу: читаем как «без ссылки». */
const refTypeOf = (raw: string | null): LedgerRefType | null => {
  const parsed = LedgerRefType.safeParse(raw)
  return parsed.success ? parsed.data : null
}

const refsOf = (rows: readonly LedgerRow[], refType: LedgerRefType): string[] => [
  ...new Set(rows.flatMap((row) => (row.refType === refType && row.refId ? [row.refId] : []))),
]

export const ledgerDetails = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
  rows: readonly LedgerRow[],
): Promise<Map<string, Detail>> => {
  const reversalIds = rows.flatMap((row) => (row.reversalOfId === null ? [] : [row.reversalOfId]))

  const [reversed, guests, items, previews] = await Promise.all([
    tx.ledgerEntry.findMany({
      where: { tenantId, id: { in: reversalIds } },
      select: { id: true, type: true, refType: true, idempotencyKey: true },
    }),
    tx.guest.findMany({
      where: { id: { in: [...new Set(rows.map((row) => row.guestId))] } },
      select: { id: true, displayName: true },
    }),
    tx.catalogItem.findMany({
      where: { tenantId, id: { in: refsOf(rows, 'catalog_item') } },
      select: { id: true, name: true },
    }),
    tx.transactionPreview.findMany({
      where: {
        tenantId,
        committedReceiptId: {
          in: RECEIPT_REF_TYPES.flatMap((refType) => refsOf(rows, refType)),
        },
      },
      select: { committedReceiptId: true, receiptNumber: true },
    }),
  ])

  const reversedById = new Map(reversed.map((row) => [row.id, row]))
  const nameOf = new Map(guests.map((guest) => [guest.id, guest.displayName]))
  const itemOf = new Map(items.map((item) => [item.id, item.name]))
  const numberOf = new Map(
    previews.flatMap((preview) =>
      preview.committedReceiptId === null || preview.receiptNumber === null
        ? []
        : [[preview.committedReceiptId, preview.receiptNumber] as const],
    ),
  )

  return new Map(
    rows.map((row) => {
      const original = row.reversalOfId === null ? undefined : reversedById.get(row.reversalOfId)
      const kind = kindOf(
        { type: row.type, refType: refTypeOf(row.refType), idempotencyKey: row.idempotencyKey },
        original === undefined
          ? null
          : {
              type: original.type,
              refType: refTypeOf(original.refType),
              idempotencyKey: original.idempotencyKey,
            },
      )

      return [
        row.id,
        {
          kind,
          note:
            row.refType === 'catalog_item' && row.refId ? (itemOf.get(row.refId) ?? null) : null,
          guestName: nameOf.get(row.guestId) ?? null,
          ...(row.refType === 'team_receipt' ? { teamTest: true as const } : {}),
          // Отмена чека тоже несёт его номер: refId у неё — тот же чек.
          receiptNumber:
            isReceiptRef(row.refType) && row.refId ? (numberOf.get(row.refId) ?? null) : null,
        },
      ]
    }),
  )
}
