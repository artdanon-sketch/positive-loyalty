import type { Prisma, SurveyRecipient, SurveyResponse } from '../generated/prisma/client'
import { asGuest, asTenant, returnPlace, type Tx } from './survey-places'

/**
 * Опросы при слиянии карт — в транзакции слияния. docs/02, раздел 5.22.
 *
 * ОДИН ЧЕЛОВЕК — ОДИН ОТВЕТ И ОДИН ПОДАРОК. Ответили обе карты — в итогах остаётся более
 * ранний законченный, второй помечен дублем и не стирается. Выданное не отбираем; место
 * невыданного второго возвращаем.
 *
 * СТРОКИ ОБОИХ ПОЛУЧАТЕЛЕЙ ПИШУТСЯ ВСЕГДА: ответ гостя начинается с той же строки, и
 * одновременный с нами либо ждёт, либо заставляет слияние повториться с начала.
 */
export const mergeSurveys = async (
  tx: Tx,
  survivorId: string,
  absorbedId: string,
  now: Date,
): Promise<void> => {
  const theirs = await rowsOf(tx, absorbedId)
  const own = await rowsOf(tx, survivorId)

  // По порядку номеров: два слияния с общими опросами не запрут друг друга.
  const surveyIds = [
    ...new Set([...theirs.recipients, ...theirs.responses].map((row) => row.surveyId)),
  ].sort()

  for (const surveyId of surveyIds) {
    const of = (row: { surveyId: string }): boolean => row.surveyId === surveyId
    await mergeRecipients(tx, own.recipients.find(of), theirs.recipients.find(of), survivorId, now)
    await mergeResponses(tx, own.responses.filter(of), theirs.responses.filter(of), survivorId)
  }

  // Экран опроса идёт за гостем, а если на основной карте открыт свой — остаётся её: нажатие
  // в прежнем сообщении всё равно дойдёт, его узнают по аккаунту Telegram.
  for (const chat of theirs.chats) {
    const taken = own.chats.some((row) => row.surveyId === chat.surveyId && row.slot === chat.slot)
    if (!taken) {
      await asTenant(tx, chat.tenantId)
      await tx.surveyChat.update({ where: { id: chat.id }, data: { guestId: survivorId } })
    }
  }
}

const rowsOf = async (tx: Tx, guestId: string) => {
  await asGuest(tx, guestId)
  return {
    recipients: await tx.surveyRecipient.findMany({ where: { guestId } }),
    responses: await tx.surveyResponse.findMany({ where: { guestId } }),
    chats: await tx.surveyChat.findMany({ where: { guestId } }),
  }
}

/** Сообщение уже ушло или уходит прямо сейчас. */
const onItsWay = (row: SurveyRecipient): boolean => row.sentAt !== null || row.claimedAt !== null

const mergeRecipients = async (
  tx: Tx,
  own: SurveyRecipient | undefined,
  theirs: SurveyRecipient | undefined,
  survivorId: string,
  now: Date,
): Promise<void> => {
  const write = async (
    row: SurveyRecipient,
    data: Prisma.SurveyRecipientUncheckedUpdateInput,
  ): Promise<void> => {
    await asTenant(tx, row.tenantId)
    await tx.surveyRecipient.update({ where: { id: row.id }, data: { ...data, touchedAt: now } })
  }

  if (theirs === undefined) {
    return
  }
  if (own === undefined) {
    await write(theirs, { guestId: survivorId })
    return
  }

  // Оба в списке: сообщение одно. Дошло или уходит на вторую карту — основной не шлём.
  const second = onItsWay(theirs)
  await write(own, second && own.delivery === 'PENDING' ? { delivery: 'SKIPPED_MERGED' } : {})
  await write(
    theirs,
    !second && theirs.delivery === 'PENDING' ? { delivery: 'SKIPPED_MERGED' } : {},
  )

  // Основной писать было некуда, а второй — есть: её вход переехал сюда же.
  if (!second && theirs.delivery === 'PENDING' && own.delivery === 'SKIPPED_NO_CHANNEL') {
    await write(own, { delivery: 'PENDING' })
  }
}

const mergeResponses = async (
  tx: Tx,
  own: readonly SurveyResponse[],
  theirs: readonly SurveyResponse[],
  survivorId: string,
): Promise<void> => {
  const live = (rows: readonly SurveyResponse[]) => rows.find((row) => row.slot === 'LIVE')
  const mine = live(own)
  const second = live(theirs)
  const pair = mine === undefined || second === undefined ? null : rank(mine, second)

  if (pair !== null) {
    // Сначала снять с дубля место «живого»: двух живых у одного гостя база не пустит.
    await asTenant(tx, pair.loser.tenantId)
    await tx.surveyResponse.update({
      where: { id: pair.loser.id },
      data: { slot: null, duplicateOfId: pair.winner.id },
    })
  }

  for (const row of theirs) {
    await asTenant(tx, row.tenantId)
    await tx.surveyResponse.update({
      where: { id: row.id },
      data: {
        guestId: survivorId,
        // Пробы сотрудника не складываются: своя у основной карты уже есть.
        ...(row.slot !== null && row.slot !== 'LIVE' && own.some((other) => other.slot === row.slot)
          ? { slot: null }
          : {}),
      },
    })
    await tx.surveyAnswer.updateMany({
      where: { responseId: row.id, tenantId: row.tenantId },
      data: { guestId: survivorId },
    })
  }

  if (pair !== null) {
    await settleGift(tx, pair)
  }
}

interface Pair {
  readonly winner: SurveyResponse
  readonly loser: SurveyResponse
}

/** Кто остаётся в итогах: раньше законченный, иначе не отказавшийся, иначе раньше начатый. */
const rank = (a: SurveyResponse, b: SurveyResponse): Pair => {
  const order = (row: SurveyResponse): readonly number[] => [
    row.finishedAt?.getTime() ?? Infinity,
    row.declinedAt === null ? 0 : 1,
    row.startedAt?.getTime() ?? Infinity,
  ]
  const [left, right] = [order(a), order(b)]
  const at = left.findIndex((value, index) => value !== right[index])
  return at === -1 || (left[at] ?? 0) < (right[at] ?? 0)
    ? { winner: a, loser: b }
    : { winner: b, loser: a }
}

const GIFT_WEIGHT = {
  NONE: 0,
  RELEASED: 0,
  RESERVED: 1,
  PENDING: 2,
  // Выдача началась — отнять уже нельзя.
  ISSUING: 3,
  ISSUED: 3,
} as const

/** Подарок на человека один: сильнейшее обещание остаётся, место второго возвращается. */
const settleGift = async (tx: Tx, { winner, loser }: Pair): Promise<void> => {
  const kept = GIFT_WEIGHT[loser.giftState] > GIFT_WEIGHT[winner.giftState] ? loser : winner
  const spare = kept === winner ? loser : winner

  const write = async (
    row: SurveyResponse,
    data: Prisma.SurveyResponseUncheckedUpdateInput,
  ): Promise<void> => {
    await asTenant(tx, row.tenantId)
    await tx.surveyResponse.update({ where: { id: row.id }, data })
  }

  // Обещали на второй карте, а отвечает человек на первой: место переходит вместе с ним.
  if (kept === loser && loser.giftState === 'RESERVED') {
    await write(loser, { giftState: 'NONE', giftHeldUntil: null })
    if (winner.declinedAt === null) {
      await write(winner, {
        giftState: winner.finishedAt === null ? 'RESERVED' : 'PENDING',
        giftHeldUntil: loser.giftHeldUntil,
      })
      return
    }
    await release(tx, loser)
    return
  }

  if (spare.giftState === 'RESERVED' || spare.giftState === 'PENDING') {
    await write(spare, { giftState: 'RELEASED' })
    await release(tx, spare)
  }
}

const release = async (tx: Tx, row: SurveyResponse): Promise<void> => {
  await asTenant(tx, row.tenantId)
  const survey = await tx.survey.findUniqueOrThrow({
    where: { id: row.surveyId },
    select: { id: true, tenantId: true },
  })
  await returnPlace(tx, survey)
}
