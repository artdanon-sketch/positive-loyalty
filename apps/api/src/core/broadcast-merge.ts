import type { BroadcastRecipient, Prisma } from '../generated/prisma/client'

/**
 * Рассылки при слиянии карт: один человек — одно сообщение и один подарок. docs/02, раздел 5.4.
 * Те же правила, что у опросов (surveys/survey-merge.ts).
 *
 * Строка влитой карты переезжает на основную — вместе с ней и её место в счёте усталости. Если
 * в рассылке обе, единственное сообщение и единственный подарок остаются за одной строкой, а
 * второй в них отказано. Уже отправленное и выданное не трогаем.
 *
 * Вызывают слияние карт (в своей транзакции) и отправка — для строк, которые слияние не
 * увидело. Контур заведения объявляет вызывающий.
 */
export const mergeBroadcasts = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
  survivorId: string,
  absorbedId: string,
  now: Date,
): Promise<void> => {
  // Отправка и выдача пишут эти же строки: ждём начатое и дальше читаем уже окончательное.
  await tx.$executeRaw`
    SELECT 1 FROM "BroadcastRecipient"
    WHERE "tenantId" = ${tenantId} AND "guestId" IN (${survivorId}, ${absorbedId})
    ORDER BY "id" FOR UPDATE
  `
  const theirs = await tx.broadcastRecipient.findMany({ where: { tenantId, guestId: absorbedId } })
  const own = await tx.broadcastRecipient.findMany({
    where: {
      tenantId,
      guestId: survivorId,
      broadcastId: { in: theirs.map((row) => row.broadcastId) },
    },
  })
  const mine = new Map(own.map((row) => [row.broadcastId, row]))

  await tx.broadcastRecipient.updateMany({
    where: {
      tenantId,
      id: { in: theirs.filter((row) => !mine.has(row.broadcastId)).map((row) => row.id) },
    },
    data: { guestId: survivorId },
  })

  for (const second of theirs) {
    const first = mine.get(second.broadcastId)
    if (first === undefined) {
      continue
    }
    const message = foldMessage(first, second)
    const gift = foldGift(first, second, now)
    for (const [row, data] of [
      [first, { ...message.first, ...gift.first }],
      [second, { ...message.second, ...gift.second }],
    ] as const) {
      if (Object.keys(data).length > 0) {
        await tx.broadcastRecipient.updateMany({ where: { id: row.id, tenantId }, data })
      }
    }
  }
}

type Patch = Prisma.BroadcastRecipientUncheckedUpdateManyInput
interface Fold {
  readonly first?: Patch
  readonly second?: Patch
}

/**
 * Причина — текстом в `error`, а не новым значением перечисления: прежняя сборка, встретив
 * незнакомое значение после отката, не показала бы владельцу архив рассылок.
 */
const SKIPPED: Patch = {
  delivery: 'SKIPPED_NO_CHANNEL',
  error: 'Карта объединена с другой: сообщение у гостя одно',
}

/** Дошло, уходит сейчас или могло дойти: сервер перезапустился, и ответа канала нет. */
const onItsWay = (row: BroadcastRecipient): boolean =>
  row.delivery === 'SENT' ||
  (row.claimedAt !== null && (row.delivery === 'PENDING' || row.channel === null))

const waits = (row: BroadcastRecipient): boolean =>
  row.delivery === 'PENDING' && row.claimedAt === null

const foldMessage = (first: BroadcastRecipient, second: BroadcastRecipient): Fold => {
  if (onItsWay(second)) {
    return waits(first) ? { first: SKIPPED } : {}
  }
  if (!waits(second)) {
    return {}
  }
  // Основной писать было некуда, а второй — есть: её вход переехал сюда же.
  return first.delivery === 'SKIPPED_NO_CHANNEL'
    ? { first: { delivery: 'PENDING', error: null }, second: SKIPPED }
    : { second: SKIPPED }
}

const foldGift = (first: BroadcastRecipient, second: BroadcastRecipient, now: Date): Fold => {
  const refused: Patch = { giftAt: now, giftSkipped: true }
  if (second.giftAt === null) {
    // Основной выдать не вышло, а вторая ещё ждала — ждёт основная.
    return first.giftAt !== null && first.giftSkipped
      ? { first: { giftAt: null, giftSkipped: false }, second: refused }
      : { second: refused }
  }
  return first.giftAt === null && !second.giftSkipped ? { first: refused } : {}
}
