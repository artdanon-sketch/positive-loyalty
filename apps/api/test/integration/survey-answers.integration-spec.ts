import { randomBytes } from 'node:crypto'

import type { TestingModule } from '@nestjs/testing'
import type { SurveyAnswerInput, SurveyGiftsOver } from '@positive/contracts'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { LedgerService } from '../../src/core/ledger.service'
import { PrismaService } from '../../src/core/prisma.service'
import { CardMergeService } from '../../src/identity/card-merge.service'
import { SurveyAnswersService } from '../../src/surveys/survey-answers.service'
import { SurveyBackgroundService } from '../../src/surveys/survey-background.service'
import type { SurveyStep } from '../../src/surveys/survey-step'

import { addGuest, DAY, HOUR, network, openStand, question, type Stand } from './surveys-context'

/**
 * Ответы и подарки опросов: деньги и обещания гостю. docs/02, раздел 5.22.
 *
 * Четыре беды, ради которых это написано: подарок дважды, обещанный и не выданный подарок,
 * подарков больше предела, чужое заведение видит ответы.
 */

const YES: SurveyAnswerInput = { position: 0, optionIds: [1] }
const LAST: SurveyAnswerInput = { position: 1, optionIds: [2] }

let stand: Stand
let owner: PrismaService
let app: TestingModule
let answers: SurveyAnswersService
let background: SurveyBackgroundService
let ledger: LedgerService

beforeAll(async () => {
  stand = await openStand()
  ;({ owner, app } = stand)
  answers = app.get(SurveyAnswersService)
  background = app.get(SurveyBackgroundService)
  ledger = app.get(LedgerService)
}, 60_000)

afterEach(() => vi.restoreAllMocks())
afterAll(() => stand.close())

interface Setup {
  readonly limit?: number | null
  readonly over?: SurveyGiftsOver
  readonly offerIds?: readonly string[]
  readonly endsAt?: Date
}

/** Идущий опрос из двух вопросов; гость приглашён от первого своего заведения. */
const running = async (
  tenantIds: readonly string[],
  guests: ReadonlyArray<{ guestId: string; tenantId?: string }>,
  { limit = 10, over = 'KEEP_ASKING', offerIds, endsAt }: Setup = {},
): Promise<string> => {
  const { id } = await owner.survey.create({
    data: {
      tenantId: tenantIds[0]!,
      venuesTotal: tenantIds.length,
      title: 'Опрос',
      status: 'RUNNING',
      audience: {},
      startsAt: new Date(Date.now() - HOUR),
      endsAt: endsAt ?? new Date(Date.now() + 5 * DAY),
      giftPoints: limit === null || offerIds !== undefined ? null : 50,
      giftLimit: limit,
      giftsOver: over,
      questions: {
        create: [question('Первый'), question('Второй')].map((q, position) => ({ ...q, position })),
      },
      tenants: {
        create: tenantIds.map((tenantId, i) => ({ tenantId, giftOfferId: offerIds?.[i] ?? null })),
      },
    },
    select: { id: true },
  })
  await owner.surveyRecipient.createMany({
    data: guests.map(({ guestId, tenantId }) => ({
      surveyId: id,
      guestId,
      tenantId: tenantId ?? tenantIds[0]!,
    })),
  })
  return id
}

const balance = async (tenantId: string, guestId: string): Promise<number> =>
  (await owner.membership.findFirstOrThrow({ where: { tenantId, guestId, mergedIntoId: null } }))
    .pointsBalance

const gifts = (surveyId: string) =>
  owner.ledgerEntry.findMany({ where: { type: 'GRANT', refId: surveyId } })

const taken = async (surveyId: string): Promise<number> =>
  (await owner.survey.findUniqueOrThrow({ where: { id: surveyId } })).giftsTaken

const responses = (surveyId: string) =>
  owner.surveyResponse.findMany({ where: { surveyId }, orderBy: { createdAt: 'asc' } })

const outcomes = (steps: readonly SurveyStep[], outcome: string): number =>
  steps.filter((step) => step.outcome === outcome).length

/** Слияние, как после подтверждённого второго входа. */
const merge = async (survivorId: string, absorbedId: string): Promise<void> => {
  const identity = await owner.guestIdentity.create({
    data: {
      guestId: absorbedId,
      provider: 'TELEGRAM',
      externalId: String(randomBytes(5).readUIntBE(0, 5)),
    },
  })
  await app.get(CardMergeService).confirm({
    survivorId,
    absorbedId,
    identityId: identity.id,
    provider: 'TELEGRAM',
  })
}

const venue = async (): Promise<string> => (await network(owner, 1)).venues[0]!.tenantId

const certificate = async (tenantId: string): Promise<string> =>
  (
    await owner.offer.create({
      data: {
        tenantId,
        type: 'GIFT_CARD',
        status: 'LIVE',
        visibility: 'VENUE_ONLY',
        audience: {},
        schedule: {},
        limits: {},
        reward: {
          kind: 'CERTIFICATE',
          value: { kind: 'FIXED_OFF', amount: 10_000 },
          validityDays: 30,
        },
        i18n: { title: { ru: 'Скидка' } },
      },
      select: { id: true },
    })
  ).id

describe('Подарок ровно один раз', () => {
  it('ОТВЕТИЛ ДО КОНЦА — БАЛЛЫ НА КАРТЕ СРАЗУ, ОДНОЙ ЗАПИСЬЮ', async () => {
    const tenantId = await venue()
    const guestId = await addGuest(owner, [tenantId])
    const surveyId = await running([tenantId], [{ guestId }])

    const first = await answers.answer(guestId, surveyId, YES)
    expect(first).toMatchObject({ outcome: 'NEXT', question: { position: 1 } })
    expect(first.gift).toEqual({ state: 'RESERVED', points: 50, promised: true })
    expect(await balance(tenantId, guestId)).toBe(0)

    const last = await answers.answer(guestId, surveyId, LAST)
    expect(last).toMatchObject({ outcome: 'DONE', gift: { state: 'ISSUED' } })
    expect(await balance(tenantId, guestId)).toBe(50)

    const [response] = await responses(surveyId)
    const [entry] = await gifts(surveyId)
    expect(response?.giftRef).toBe(entry?.id)
    expect(entry?.idempotencyKey).toBe(`survey:${response!.id}`)
  })

  it('ДВАДЦАТЬ ПОСЛЕДНИХ ОТВЕТОВ РАЗОМ — ОДИН ПОДАРОК И ОДИН ОТВЕТ', async () => {
    const tenantId = await venue()
    const guestId = await addGuest(owner, [tenantId])
    const surveyId = await running([tenantId], [{ guestId }])
    await answers.answer(guestId, surveyId, YES)

    const steps = await Promise.all(
      Array.from({ length: 20 }, () => answers.answer(guestId, surveyId, LAST)),
    )

    expect(outcomes(steps, 'DONE')).toBe(20)
    expect(await gifts(surveyId)).toHaveLength(1)
    expect(await balance(tenantId, guestId)).toBe(50)
    expect(await owner.surveyAnswer.count({ where: { surveyId } })).toBe(2)
    expect(await taken(surveyId)).toBe(1)
  })

  it('TELEGRAM И ПРИЛОЖЕНИЕ СРАЗУ: ПЕРВЫЙ ОТВЕТ ОДИН, МЕСТО ОДНО', async () => {
    const tenantId = await venue()
    const guestId = await addGuest(owner, [tenantId])
    const surveyId = await running([tenantId], [{ guestId }])

    const steps = await Promise.all([
      answers.answer(guestId, surveyId, { position: 0, optionIds: [1] }),
      answers.answer(guestId, surveyId, { position: 0, optionIds: [2] }),
    ])

    expect(outcomes(steps, 'NEXT')).toBe(1)
    expect(outcomes(steps, 'STALE')).toBe(1)
    expect(await responses(surveyId)).toHaveLength(1)
    expect(await owner.surveyAnswer.count({ where: { surveyId } })).toBe(1)
    expect(await taken(surveyId)).toBe(1)

    // Начал там — закончил здесь.
    expect((await answers.current(guestId, surveyId)).question?.position).toBe(1)
  })

  it('СТАРАЯ КНОПКА НИЧЕГО НЕ ПИШЕТ И ПОКАЗЫВАЕТ ТЕКУЩИЙ ВОПРОС', async () => {
    const tenantId = await venue()
    const guestId = await addGuest(owner, [tenantId])
    const surveyId = await running([tenantId], [{ guestId }])
    await answers.answer(guestId, surveyId, YES)

    const again = await answers.answer(guestId, surveyId, { position: 0, optionIds: [2] })

    expect(again).toMatchObject({ outcome: 'STALE', question: { position: 1 } })
    const [answer] = await owner.surveyAnswer.findMany({ where: { surveyId } })
    expect(answer?.optionIds).toEqual([1])
  })

  it('НЕСУЩЕСТВУЮЩИЙ ВАРИАНТ И НЕПРИГЛАШЁННЫЙ — НИЧЕГО НЕ ЗАПИСАНО', async () => {
    const tenantId = await venue()
    const guestId = await addGuest(owner, [tenantId])
    const stranger = await addGuest(owner, [tenantId])
    const surveyId = await running([tenantId], [{ guestId }])

    await expect(
      answers.answer(guestId, surveyId, { position: 0, optionIds: [9] }),
    ).rejects.toThrow()
    await expect(
      answers.answer(guestId, surveyId, { position: 0, optionIds: [1, 2] }),
    ).rejects.toThrow()
    expect((await answers.answer(stranger, surveyId, YES)).outcome).toBe('NOT_FOUND')

    expect(await responses(surveyId)).toHaveLength(0)
    expect(await taken(surveyId)).toBe(0)
  })
})

describe('Обещанное доходит', () => {
  it('УПАЛО МЕЖДУ ОТВЕТОМ И ВЫДАЧЕЙ — ФОН ДОВЫДАЁТ, И ОДИН РАЗ', async () => {
    const tenantId = await venue()
    const guestId = await addGuest(owner, [tenantId])
    const surveyId = await running([tenantId], [{ guestId }])
    await answers.answer(guestId, surveyId, YES)

    vi.spyOn(ledger, 'grant').mockRejectedValueOnce(new Error('связь оборвалась'))
    const last = await answers.answer(guestId, surveyId, LAST)
    // «Баллы у вас» не говорим, пока их нет.
    expect(last).toMatchObject({ outcome: 'DONE', gift: { state: 'PENDING' } })
    expect((await responses(surveyId))[0]?.giftError).toBe('связь оборвалась')

    await background.tick()
    await background.tick()

    expect(await gifts(surveyId)).toHaveLength(1)
    expect((await responses(surveyId))[0]).toMatchObject({ giftState: 'ISSUED', giftError: null })
  })

  it('БАЛЛЫ ПРИШЛИ, А ОТМЕТКА НЕТ: ПОВТОР ВТОРОЙ РАЗ НЕ ДАРИТ', async () => {
    const tenantId = await venue()
    const guestId = await addGuest(owner, [tenantId])
    const surveyId = await running([tenantId], [{ guestId }])
    await answers.answer(guestId, surveyId, YES)
    await answers.answer(guestId, surveyId, LAST)
    // Процесс умер сразу после записи журнала.
    await owner.surveyResponse.updateMany({
      where: { surveyId },
      data: { giftState: 'ISSUING', giftRef: null, giftIssuedAt: null },
    })

    await background.tick()

    expect(await balance(tenantId, guestId)).toBe(50)
    const [response] = await responses(surveyId)
    expect(response?.giftState).toBe('ISSUED')
    expect(response?.giftRef).toBe((await gifts(surveyId))[0]?.id)
  })

  it('СЕРТИФИКАТ ВЫКЛЮЧИЛИ ПОСЛЕ ЗАПУСКА — ОТВЕТИВШИЙ ВСЁ РАВНО ПОЛУЧАЕТ', async () => {
    const tenantId = await venue()
    const offerId = await certificate(tenantId)
    const guestId = await addGuest(owner, [tenantId])
    const surveyId = await running([tenantId], [{ guestId }], { offerIds: [offerId] })
    await answers.answer(guestId, surveyId, YES)
    await owner.offer.update({ where: { id: offerId }, data: { status: 'PAUSED' } })

    expect(await answers.answer(guestId, surveyId, LAST)).toMatchObject({
      gift: { state: 'ISSUED', points: null },
    })
    expect(await owner.offerGrant.count({ where: { offerId, guestId } })).toBe(1)
  })

  it('ОСТАНОВИЛИ: НАЧАВШИЙ ДОПИСЫВАЕТ СУТКИ И ПОЛУЧАЕТ, НОВЫЙ — НЕТ', async () => {
    const tenantId = await venue()
    const begun = await addGuest(owner, [tenantId])
    const late = await addGuest(owner, [tenantId])
    const slow = await addGuest(owner, [tenantId])
    const surveyId = await running(
      [tenantId],
      [begun, late, slow].map((guestId) => ({ guestId })),
    )
    await answers.answer(begun, surveyId, YES)
    await answers.answer(slow, surveyId, YES)
    const stoppedAt = new Date()
    await owner.survey.update({
      where: { id: surveyId },
      data: { status: 'STOPPED', closedAt: stoppedAt },
    })

    expect((await answers.answer(late, surveyId, YES)).outcome).toBe('CLOSED')

    const in23h = new Date(stoppedAt.getTime() + 23 * HOUR)
    expect(await answers.answer(begun, surveyId, LAST, in23h)).toMatchObject({
      outcome: 'DONE',
      gift: { state: 'ISSUED' },
    })
    const in25h = new Date(stoppedAt.getTime() + 25 * HOUR)
    expect((await answers.answer(slow, surveyId, LAST, in25h)).outcome).toBe('CLOSED')
  })

  it('БЕРЁГ МЕСТО С ПЕРВОГО ОТВЕТА, А ОПРОС ОСТАНОВИЛИ ПОЗЖЕ: МЕСТО ЖДЁТ ДО КОНЦА ЕГО СУТОК', async () => {
    const tenantId = await venue()
    const guestId = await addGuest(owner, [tenantId])
    const surveyId = await running([tenantId], [{ guestId }])
    const start = Date.now()
    await answers.answer(guestId, surveyId, YES, new Date(start))
    await owner.survey.update({
      where: { id: surveyId },
      data: { status: 'STOPPED', closedAt: new Date(start + 20 * HOUR) },
    })

    await background.tick(new Date(start + 25 * HOUR))
    expect(await taken(surveyId)).toBe(1)

    await background.tick(new Date(start + 45 * HOUR))
    expect(await taken(surveyId)).toBe(0)
  })
})

describe('Предел', () => {
  it('ПОСЛЕДНЕЕ МЕСТО НА ДВОИХ — ДОСТАЁТСЯ ОДНОМУ, ВТОРОМУ СКАЗАНО ДО ОТВЕТА', async () => {
    const tenantId = await venue()
    const guests = [await addGuest(owner, [tenantId]), await addGuest(owner, [tenantId])]
    const surveyId = await running(
      [tenantId],
      guests.map((guestId) => ({ guestId })),
      { limit: 1 },
    )

    const steps = await Promise.all(guests.map((id) => answers.answer(id, surveyId, YES)))

    expect(outcomes(steps, 'NEXT')).toBe(1)
    expect(outcomes(steps, 'GIFTS_OVER')).toBe(1)
    expect(steps.find((step) => step.outcome === 'GIFTS_OVER')?.canGoOn).toBe(true)
    expect(await responses(surveyId)).toHaveLength(1)
    expect(await taken(surveyId)).toBe(1)

    // Согласился без подарка — отвечает, и подарка не получает.
    const second = guests[steps.findIndex((step) => step.outcome === 'GIFTS_OVER')]!
    await answers.answer(second, surveyId, { ...YES, withoutGift: true })
    expect(await answers.answer(second, surveyId, LAST)).toMatchObject({
      outcome: 'DONE',
      gift: { state: 'NONE' },
    })
    expect(await gifts(surveyId)).toHaveLength(0)
  })

  it('ПЯТНАДЦАТЬ ГОСТЕЙ НА ПЯТЬ ПОДАРКОВ РАЗОМ — ВЫДАНО ПЯТЬ', async () => {
    const tenantId = await venue()
    const guests = await Promise.all(Array.from({ length: 15 }, () => addGuest(owner, [tenantId])))
    const surveyId = await running(
      [tenantId],
      guests.map((guestId) => ({ guestId })),
      { limit: 5 },
    )

    const steps = await Promise.all(guests.map((id) => answers.answer(id, surveyId, YES)))
    const inside = guests.filter((_, i) => steps[i]?.outcome === 'NEXT')
    await Promise.all(inside.map((id) => answers.answer(id, surveyId, LAST)))

    expect(inside).toHaveLength(5)
    expect(await gifts(surveyId)).toHaveLength(5)
    expect(await taken(surveyId)).toBe(5)
  })

  it('САМА БАЗА НЕ ДАЁТ ЗАНЯТЬ СВЕРХ ПРЕДЕЛА И ВЕРНУТЬ НЕЗАНЯТОЕ', async () => {
    const tenantId = await venue()
    const surveyId = await running([tenantId], [], { limit: 1 })
    const put = (giftsTaken: number) =>
      owner.survey.update({ where: { id: surveyId }, data: { giftsTaken } })

    await expect(put(2)).rejects.toThrow()
    await expect(put(-1)).rejects.toThrow()
  })

  it('НЕ ДОПИСАЛ ЗА СУТКИ — МЕСТО ДРУГОМУ; ВЕРНУЛСЯ — ЧЕСТНО СКАЗАНО, ЧТО КОНЧИЛИСЬ', async () => {
    const tenantId = await venue()
    const [slow, next] = [await addGuest(owner, [tenantId]), await addGuest(owner, [tenantId])]
    const surveyId = await running([tenantId], [{ guestId: slow }, { guestId: next }], { limit: 1 })
    const start = Date.now()
    await answers.answer(slow, surveyId, YES, new Date(start))

    await background.tick(new Date(start + 23 * HOUR))
    expect(await taken(surveyId)).toBe(1)
    const later = new Date(start + 25 * HOUR)
    await background.tick(later)
    await background.tick(later)
    expect(await taken(surveyId)).toBe(0)

    expect((await answers.answer(next, surveyId, YES, later)).outcome).toBe('NEXT')
    expect((await answers.answer(slow, surveyId, LAST, later)).outcome).toBe('GIFTS_OVER')
    expect(
      await answers.answer(slow, surveyId, { ...LAST, withoutGift: true }, later),
    ).toMatchObject({ outcome: 'DONE', gift: { state: 'NONE' } })
  })

  it('МЕСТО ВЕРНУЛОСЬ, НО ЕЩЁ СВОБОДНО — ДОПИСАВШИЙ ЕГО ЗАНИМАЕТ СНОВА', async () => {
    const tenantId = await venue()
    const guestId = await addGuest(owner, [tenantId])
    const surveyId = await running([tenantId], [{ guestId }], { limit: 1 })
    const start = Date.now()
    await answers.answer(guestId, surveyId, YES, new Date(start))
    const later = new Date(start + 30 * HOUR)
    await background.tick(later)

    expect(await answers.answer(guestId, surveyId, LAST, later)).toMatchObject({
      outcome: 'DONE',
      gift: { state: 'ISSUED' },
    })
    expect(await taken(surveyId)).toBe(1)
  })

  it('«ЗАКОНЧИТЬ, КОГДА КОНЧАТСЯ»: РАЗОБРАЛИ — ОПРОС ЗАКРЫТ, НАЧАВШИЙ ДОПИСЫВАЕТ', async () => {
    const tenantId = await venue()
    const [first, second] = [await addGuest(owner, [tenantId]), await addGuest(owner, [tenantId])]
    const surveyId = await running([tenantId], [{ guestId: first }, { guestId: second }], {
      limit: 1,
      over: 'FINISH',
    })
    await answers.answer(first, surveyId, YES)
    expect(await answers.answer(second, surveyId, { ...YES, withoutGift: true })).toMatchObject({
      outcome: 'GIFTS_OVER',
      canGoOn: false,
    })

    await background.tick()
    expect((await owner.survey.findUniqueOrThrow({ where: { id: surveyId } })).status).toBe(
      'FINISHED',
    )
    expect((await answers.answer(second, surveyId, YES)).outcome).toBe('CLOSED')
    expect((await answers.answer(first, surveyId, LAST)).gift?.state).toBe('ISSUED')
  })

  it('ОТКАЗАЛСЯ — МЕСТО ВЕРНУЛОСЬ СРАЗУ, ПОВТОР НЕ ВОЗВРАЩАЕТ ВТОРОЙ РАЗ', async () => {
    const tenantId = await venue()
    const guestId = await addGuest(owner, [tenantId])
    const surveyId = await running([tenantId], [{ guestId }])
    await answers.answer(guestId, surveyId, YES)

    await Promise.all([answers.decline(guestId, surveyId), answers.decline(guestId, surveyId)])

    expect(await taken(surveyId)).toBe(0)
    expect((await answers.answer(guestId, surveyId, LAST)).outcome).toBe('DECLINED')
  })
})

describe('Слияние карт', () => {
  const twoCards = async (setup: Setup = {}) => {
    const { venues } = await network(owner, 2)
    const [kefir, thai] = [venues[0]!.tenantId, venues[1]!.tenantId]
    const main = await addGuest(owner, [kefir, thai])
    const second = await addGuest(owner, [kefir, thai])
    const surveyId = await running(
      [kefir, thai],
      [
        { guestId: main, tenantId: kefir },
        { guestId: second, tenantId: thai },
      ],
      setup,
    )
    return { kefir, thai, main, second, surveyId }
  }

  const total = async (tenantIds: readonly string[], guestId: string): Promise<number> => {
    const all = await Promise.all(tenantIds.map((id) => balance(id, guestId)))
    return all.reduce((sum, points) => sum + points, 0)
  }

  it('СЛИЛИ ДО ОТВЕТОВ: ПРИГЛАШЕНИЕ ОДНО, ОТВЕТ СО СТАРОЙ КАРТЫ ПРИНЯТ НА ОСНОВНУЮ', async () => {
    const { kefir, thai, main, second, surveyId } = await twoCards()
    await merge(main, second)

    await answers.answer(second, surveyId, YES)
    await answers.answer(main, surveyId, LAST)

    expect(await responses(surveyId)).toMatchObject([{ guestId: main, giftState: 'ISSUED' }])
    expect(await total([kefir, thai], main)).toBe(50)
    const pending = await owner.surveyRecipient.count({ where: { surveyId, delivery: 'PENDING' } })
    expect(pending).toBe(1)
  })

  it('СЛИЛИ ПОСРЕДИ ОТВЕТОВ: ПРОДОЛЖАЕТ С ТОГО ЖЕ ВОПРОСА, МЕСТО ОДНО', async () => {
    const { kefir, thai, main, second, surveyId } = await twoCards()
    await answers.answer(second, surveyId, YES)

    await merge(main, second)

    const step = await answers.answer(main, surveyId, LAST)
    expect(step).toMatchObject({ outcome: 'DONE', gift: { state: 'ISSUED' } })
    expect(await taken(surveyId)).toBe(1)
    // Дарит то заведение, от имени которого он отвечал.
    expect(await balance(thai, main)).toBe(50)
    expect(await balance(kefir, main)).toBe(0)
    const rows = await owner.surveyAnswer.findMany({ where: { surveyId } })
    expect(rows.map((row) => row.guestId)).toEqual([main, main])
  })

  it('НАЧАЛИ ОБЕ: ОСТАЁТСЯ ОДИН ОТВЕТ, ВТОРОЕ МЕСТО ВЕРНУЛОСЬ', async () => {
    const { main, second, surveyId } = await twoCards()
    await answers.answer(main, surveyId, YES)
    await answers.answer(second, surveyId, YES)
    expect(await taken(surveyId)).toBe(2)

    await merge(main, second)
    expect(await taken(surveyId)).toBe(1)

    await answers.answer(main, surveyId, LAST)
    expect(await gifts(surveyId)).toHaveLength(1)
    const rows = await responses(surveyId)
    expect(rows.filter((row) => row.slot === 'LIVE')).toHaveLength(1)
    expect(rows.find((row) => row.slot === null)?.duplicateOfId).toBe(
      rows.find((row) => row.slot === 'LIVE')?.id,
    )
  })

  it('ОТВЕТИЛИ ОБЕ ДО СЛИЯНИЯ: ВЫДАННОЕ НЕ ОТБИРАЕМ, В ИТОГАХ — РАННИЙ', async () => {
    const { kefir, thai, main, second, surveyId } = await twoCards()
    for (const guestId of [second, main]) {
      await answers.answer(guestId, surveyId, YES)
      await answers.answer(guestId, surveyId, LAST)
    }

    await merge(main, second)
    await background.tick()

    expect(await total([kefir, thai], main)).toBe(100)
    expect(await taken(surveyId)).toBe(2)
    const rows = await responses(surveyId)
    expect(rows).toMatchObject([
      { tenantId: thai, slot: 'LIVE', guestId: main },
      { tenantId: kefir, slot: null, guestId: main },
    ])
    expect(rows[1]?.duplicateOfId).toBe(rows[0]?.id)
  })

  it('ОДИН ВЫДАН, ВТОРОЙ ЕЩЁ ЖДАЛ: ВТОРОЙ СНЯТ, МЕСТО ВЕРНУЛОСЬ', async () => {
    const { kefir, thai, main, second, surveyId } = await twoCards()
    await answers.answer(main, surveyId, YES)
    await answers.answer(main, surveyId, LAST)
    await answers.answer(second, surveyId, YES)
    await answers.answer(second, surveyId, LAST)
    // Как будто второй подарок ещё не начали выдавать.
    const waiting = (await responses(surveyId)).find((row) => row.guestId === second)!
    await owner.surveyResponse.update({ where: { id: waiting.id }, data: { giftState: 'PENDING' } })

    await merge(main, second)

    expect(await taken(surveyId)).toBe(1)
    const after = await owner.surveyResponse.findUniqueOrThrow({ where: { id: waiting.id } })
    expect(after).toMatchObject({ giftState: 'RELEASED', slot: null })
    // Баллы, пришедшие до этого искусственного отката, на месте: журнал не трогали.
    expect(await total([kefir, thai], main)).toBe(100)
  })

  it('ОТВЕТИЛ БЕЗ ПОДАРКА, А НА ВТОРОЙ КАРТЕ МЕСТО ДЕРЖАЛОСЬ — ОБЕЩАННОЕ ОТДАНО', async () => {
    const { main, second, surveyId } = await twoCards({ limit: 1 })
    await answers.answer(second, surveyId, YES)
    await answers.answer(main, surveyId, { ...YES, withoutGift: true })
    await answers.answer(main, surveyId, { ...LAST, withoutGift: true })

    await merge(main, second)
    await background.tick()

    expect(await gifts(surveyId)).toHaveLength(1)
    expect(await taken(surveyId)).toBe(1)
  })

  it('СЛИЯНИЕ И ПОСЛЕДНИЕ ОТВЕТЫ В ОДНУ СЕКУНДУ — ПОДАРКОВ НЕ БОЛЬШЕ, ЧЕМ ЗАНЯТО МЕСТ', async () => {
    for (let round = 0; round < 4; round += 1) {
      const { kefir, thai, main, second, surveyId } = await twoCards()
      await answers.answer(second, surveyId, YES)

      const [step] = await Promise.all([
        answers.answer(second, surveyId, LAST),
        merge(main, second),
        answers.answer(main, surveyId, YES),
      ])
      await background.tick()

      expect(['DONE', 'NEXT', 'STALE']).toContain(step.outcome)
      const rows = await responses(surveyId)
      expect(rows.every((row) => row.guestId === main)).toBe(true)
      expect(rows.filter((row) => row.slot === 'LIVE')).toHaveLength(1)
      const holding = rows.filter(
        (row) => row.giftState === 'ISSUED' || row.giftState === 'RESERVED',
      )
      expect(await taken(surveyId)).toBe(holding.length)
      expect(await gifts(surveyId)).toHaveLength(1)
      expect(await total([kefir, thai], main)).toBe(50)
    }
  }, 60_000)

  it('СЕРТИФИКАТ ВЫДАВАЛИ ВО ВРЕМЯ СЛИЯНИЯ — ОН НА ОСНОВНОЙ КАРТЕ', async () => {
    const { venues } = await network(owner, 1)
    const { tenantId } = venues[0]!
    const offerId = await certificate(tenantId)
    const [main, second] = [await addGuest(owner, [tenantId]), await addGuest(owner, [tenantId])]
    const surveyId = await running([tenantId], [{ guestId: second }], { offerIds: [offerId] })
    await answers.answer(second, surveyId, YES)

    await Promise.all([answers.answer(second, surveyId, LAST), merge(main, second)])
    await background.tick()

    const grants = await owner.offerGrant.findMany({ where: { offerId } })
    expect(grants.map((grant) => grant.guestId)).toEqual([main])
  })

  it('«НЕ ПРИСЫЛАТЬ ОПРОСЫ» — РЕШЕНИЕ ЧЕЛОВЕКА: СЛИЯНИЕ ЕГО НЕ ОТМЕНЯЕТ', async () => {
    const { main, second } = await twoCards()
    await answers.setOptOut(second, true)
    await merge(main, second)
    const { surveysOptOut } = await owner.guest.findUniqueOrThrow({ where: { id: main } })
    expect(surveysOptOut).toBe(true)
  })
})

describe('Кто что видит', () => {
  it('ЧУЖОЕ ЗАВЕДЕНИЕ, СОСЕД ПО СЕТИ И ЧУЖОЙ ГОСТЬ — 0 СТРОК ОТВЕТОВ', async () => {
    const { venues } = await network(owner, 2)
    const [kefir, thai] = [venues[0]!.tenantId, venues[1]!.tenantId]
    const foreign = await venue()
    const guestId = await addGuest(owner, [kefir, thai])
    const other = await addGuest(owner, [kefir])
    const surveyId = await running([kefir, thai], [{ guestId }])
    await answers.answer(guestId, surveyId, YES)

    const prisma = app.get(PrismaService)
    const see = (contour: 'tenant' | 'guest' | 'none', id: string) => {
      const read = async (tx: Parameters<Parameters<typeof prisma.forTenant>[1]>[0]) => ({
        surveys: await tx.survey.count({ where: { id: surveyId } }),
        questions: await tx.surveyQuestion.count({ where: { surveyId } }),
        venues: await tx.surveyTenant.count({ where: { surveyId } }),
        invited: await tx.surveyRecipient.count({ where: { surveyId } }),
        responses: await tx.surveyResponse.count({ where: { surveyId } }),
        answers: await tx.surveyAnswer.count({ where: { surveyId } }),
      })
      if (contour === 'none') return prisma.$transaction(read)
      return contour === 'tenant' ? prisma.forTenant(id, read) : prisma.forGuest(id, read)
    }
    const nothing = { surveys: 0, questions: 0, venues: 0, invited: 0, responses: 0, answers: 0 }

    expect(await see('tenant', foreign)).toEqual(nothing)
    expect(await see('guest', other)).toEqual(nothing)
    expect(await see('none', '')).toEqual(nothing)
    // Сосед по сети участвует: опрос видит, чужих ответов — нет.
    expect(await see('tenant', thai)).toEqual({ ...nothing, surveys: 1, questions: 2, venues: 1 })
    expect(await see('tenant', kefir)).toMatchObject({ invited: 1, responses: 1, answers: 1 })
    expect(await see('guest', guestId)).toMatchObject({ surveys: 1, invited: 1, answers: 1 })
  })

  it('СОСЕД НЕ ПЕРЕПИШЕТ ЧУЖОЙ ОПРОС, ОТВЕТЫ НЕ СТИРАЕТ НИКТО', async () => {
    const { venues } = await network(owner, 2)
    const [kefir, thai] = [venues[0]!.tenantId, venues[1]!.tenantId]
    const guestId = await addGuest(owner, [kefir])
    const surveyId = await running([kefir, thai], [{ guestId }])
    await answers.answer(guestId, surveyId, YES)
    const prisma = app.get(PrismaService)

    const { count } = await prisma.forTenant(thai, (tx) =>
      tx.survey.updateMany({ where: { id: surveyId }, data: { title: 'взлом' } }),
    )
    expect(count).toBe(0)
    await expect(
      prisma.forTenant(kefir, (tx) => tx.surveyAnswer.deleteMany({ where: { surveyId } })),
    ).rejects.toThrow()
  })
})

describe('Фон', () => {
  it('НАЧИНАЕТ НАЗНАЧЕННЫЙ И ЗАКАНЧИВАЕТ ВЫШЕДШИЙ — ДАЖЕ КОГДА РАБОТА ТОЛЬКО У СОСЕДА', async () => {
    const { venues } = await network(owner, 2)
    const [kefir, thai] = [venues[0]!.tenantId, venues[1]!.tenantId]
    const surveyId = await running([kefir, thai], [], { endsAt: new Date(Date.now() + 2 * HOUR) })
    await owner.survey.update({
      where: { id: surveyId },
      data: { status: 'SCHEDULED', startsAt: new Date(Date.now() + HOUR) },
    })
    const status = async () =>
      (await owner.survey.findUniqueOrThrow({ where: { id: surveyId } })).status

    await background.tick()
    expect(await status()).toBe('SCHEDULED')
    await background.tick(new Date(Date.now() + 1.5 * HOUR))
    expect(await status()).toBe('RUNNING')
    await background.tick(new Date(Date.now() + 3 * HOUR))
    expect(await status()).toBe('FINISHED')
  })

  it('ЧЕРНОВИК ФОН НЕ ТРОГАЕТ, А ЗАВЕДЕНИЯ БЕЗ РАБОТЫ НЕ ПЕРЕБИРАЕТ', async () => {
    const tenantId = await venue()
    const surveyId = await running([tenantId], [])
    const rows = await app.get(PrismaService).$queryRaw<Array<{ tenantId: string }>>`
      SELECT "tenantId" FROM background_tenants('SURVEYS', now())
    `
    expect(rows.map((row) => row.tenantId)).not.toContain(tenantId)
    await owner.survey.update({
      where: { id: surveyId },
      data: { status: 'DRAFT', endsAt: new Date(0) },
    })
    await background.tick()
    expect((await owner.survey.findUniqueOrThrow({ where: { id: surveyId } })).status).toBe('DRAFT')
  })
})
