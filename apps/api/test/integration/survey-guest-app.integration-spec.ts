import { GuestSurvey, GuestSurveys } from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { resetEnvCache } from '../../src/common/config/env'
import { signGuestToken } from '../../src/common/tenant/access-token'
import type { PrismaService } from '../../src/core/prisma.service'
import { SurveyAnswersService } from '../../src/surveys/survey-answers.service'

import { addGuest, DAY, network, openStand, question, type Stand } from './surveys-context'

/** Опрос в приложении гостя: маршруты `/v1/guest/surveys`. docs/02, раздел 5.22. */

const SECRET = 'surveys-test-secret-not-used-anywhere-else-1'

let stand: Stand
let owner: PrismaService
let tenantId: string
let guestId: string

beforeAll(async () => {
  stand = await openStand()
  owner = stand.owner
}, 60_000)
afterAll(() => stand.close())

beforeEach(async () => {
  tenantId = (await network(owner, 1)).venues[0]!.tenantId
  await owner.tenant.update({ where: { id: tenantId }, data: { brandName: 'Kefir' } })
  guestId = await addGuest(owner, [tenantId])
})

const survey = async (
  patch: { giftLimit?: number; giftsOver?: 'KEEP_ASKING' | 'FINISH'; endsAt?: Date } = {},
  guests: readonly string[] = [guestId],
): Promise<string> => {
  const { id } = await owner.survey.create({
    data: {
      tenantId,
      venuesTotal: 1,
      title: 'Опрос',
      status: 'RUNNING',
      audience: {},
      startsAt: new Date(Date.now() - DAY),
      endsAt: new Date(Date.now() + DAY),
      giftPoints: 5_000,
      giftLimit: 10,
      giftsOver: 'KEEP_ASKING',
      questions: {
        create: [
          {
            ...question('Понравилось?'),
            texts: { ru: 'Понравилось?', en: 'Did you like it?' },
            options: [
              { id: 1, texts: { ru: 'Да', en: 'Yes' } },
              { id: 2, texts: { ru: 'Нет', en: 'No' } },
            ],
            position: 0,
          },
          {
            kind: 'RATING',
            allowOwn: false,
            texts: { ru: 'Оцените', en: 'Rate us' },
            options: [],
            position: 1,
          },
        ],
      },
      tenants: { create: { tenantId } },
      ...patch,
    },
    select: { id: true },
  })
  await owner.surveyRecipient.createMany({
    data: guests.map((guest) => ({ surveyId: id, guestId: guest, tenantId })),
  })
  return id
}

const call = (method: 'get' | 'post' | 'put', path: string, body?: object, who = guestId) => {
  const sent = request(stand.server())
    [method](`/v1/guest/surveys${path}`)
    .set('Authorization', `Bearer ${signGuestToken({ guestId: who }, SECRET)}`)
  return body === undefined ? sent : sent.send(body)
}
const list = async (who = guestId): Promise<string[]> => {
  const response = await call('get', '', undefined, who)
  return GuestSurveys.parse(response.body).items.map((item) => item.id)
}

describe('Опрос в приложении гостя', () => {
  it('ОТ КАРТОЧКИ ДО «БАЛЛЫ У ВАС»; СО СПАСИБО ФОНУ ПИСАТЬ НЕ О ЧЕМ', async () => {
    const id = await survey()
    const [item] = GuestSurveys.parse((await call('get', '?locale=en')).body).items
    expect(item).toMatchObject({
      id,
      venue: 'Kefir',
      locale: 'en',
      question: { text: 'Did you like it?', options: [{ text: 'Yes' }, { text: 'No' }] },
      gift: { kind: 'POINTS', amount: 5_000 },
      giftState: 'PROMISED',
    })
    // На тайский не переведено — весь опрос на исходном языке, а не вперемешку.
    expect(GuestSurvey.parse((await call('get', `/${id}?locale=th`)).body).locale).toBe('ru')

    const next = await call('post', `/${id}/answer`, { position: 0, optionIds: [1] })
    expect(next.body).toMatchObject({ outcome: 'NEXT', question: { position: 1 } })
    const repeat = await call('post', `/${id}/answer`, { position: 0, optionIds: [2] })
    expect(repeat.body).toMatchObject({ outcome: 'STALE', question: { position: 1 } })
    const last = await call('post', `/${id}/answer`, { position: 1, rating: 5 })
    expect(GuestSurvey.parse(last.body)).toMatchObject({ outcome: 'DONE', giftState: 'GIVEN' })

    expect(await list()).toEqual([])
    const saved = await owner.surveyResponse.findFirstOrThrow({ where: { surveyId: id } })
    expect(saved.giftToldAt).not.toBeNull()
    expect(await owner.surveyAnswer.count({ where: { surveyId: id } })).toBe(2)
  })

  it('НАЧАЛ В TELEGRAM — ДОПИСЫВАЕТ ЗДЕСЬ С ТОГО ЖЕ ВОПРОСА', async () => {
    const id = await survey()
    await stand.app.get(SurveyAnswersService).answer(guestId, id, { position: 0, optionIds: [1] })
    const response = await call('get', '')
    expect(GuestSurveys.parse(response.body).items).toMatchObject([
      { id, question: { position: 1 } },
    ])
  })

  it('ЧУЖОЙ, НЕСУЩЕСТВУЮЩИЙ И КРИВОЙ АДРЕС — ОДИН И ТОТ ЖЕ 404, И НИЧЕГО НЕ ЗАПИСАНО', async () => {
    const id = await survey()
    const stranger = await addGuest(owner, [tenantId])

    expect(await list(stranger)).toEqual([])
    for (const path of [`/${id}`, '/00000000-0000-4000-8000-000000000000', '/что-то']) {
      expect((await call('get', encodeURI(path), undefined, stranger)).status).toBe(404)
    }
    const answer = await call(
      'post',
      `/${id}/answer`,
      { position: 0, optionIds: [1], guestId },
      stranger,
    )
    expect(answer.status).toBe(400)
    expect(
      (await call('post', `/${id}/answer`, { position: 0, optionIds: [1] }, stranger)).status,
    ).toBe(404)
    expect((await call('post', `/${id}/decline`, {}, stranger)).status).toBe(404)
    expect((await request(stand.server()).get('/v1/guest/surveys')).status).toBe(401)
    expect(await owner.surveyResponse.count({ where: { surveyId: id } })).toBe(0)
  })

  it('ПОДАРКИ КОНЧИЛИСЬ: БЕЗ ПОДАРКА СПРАШИВАЕМ, ТОЛЬКО ЕСЛИ ТАК РЕШИЛ ВЛАДЕЛЕЦ', async () => {
    const [first, second] = [await addGuest(owner, [tenantId]), guestId]
    const asking = await survey({ giftLimit: 1 }, [first, second])
    const finishing = await survey({ giftLimit: 1, giftsOver: 'FINISH' }, [first, second])
    for (const id of [asking, finishing]) {
      await call('post', `/${id}/answer`, { position: 0, optionIds: [1] }, first)
    }

    expect(await list()).toEqual([asking])
    const refused = await call('post', `/${asking}/answer`, { position: 0, optionIds: [1] })
    expect(refused.body).toMatchObject({ outcome: 'GIFTS_OVER', canGoOn: true, gift: null })
    const agreed = await call('post', `/${asking}/answer`, {
      position: 0,
      optionIds: [1],
      withoutGift: true,
    })
    expect(agreed.body).toMatchObject({ outcome: 'NEXT', giftState: 'NONE', gift: null })
  })

  it('НЕ ХОЧУ ОТВЕЧАТЬ, НЕ ПРИСЫЛАТЬ, ВЫКЛЮЧАТЕЛЬ: НАЧАТОЕ ДОСТУПНО, НОВОЕ — НЕТ', async () => {
    const [declined, begun, fresh] = [await survey(), await survey(), await survey()]
    expect((await call('post', `/${declined}/decline`, {})).body).toMatchObject({
      outcome: 'DECLINED',
    })
    await call('post', `/${begun}/answer`, { position: 0, optionIds: [1] })
    expect(new Set(await list())).toEqual(new Set([begun, fresh]))

    expect((await call('put', '/settings', { surveys: false })).body).toEqual({ surveys: false })
    expect((await call('get', '/settings')).body).toEqual({ surveys: false })
    expect(await list()).toEqual([begun])
    await call('put', '/settings', { surveys: true })
    expect(await list()).toHaveLength(2)

    process.env['SURVEYS_ENABLED'] = '0'
    resetEnvCache()
    try {
      expect(await list()).toEqual([begun])
      expect(
        (await call('post', `/${begun}/answer`, { position: 1, rating: 4 })).body,
      ).toMatchObject({ outcome: 'DONE', giftState: 'GIVEN' })
    } finally {
      process.env['SURVEYS_ENABLED'] = '1'
      resetEnvCache()
    }
  })

  it('СРОК ВЫШЕЛ: КАРТОЧКИ НЕТ, ПО ССЫЛКЕ — «ЗАКОНЧИЛСЯ»', async () => {
    const id = await survey({ endsAt: new Date(Date.now() - 1_000) })
    expect(await list()).toEqual([])
    expect((await call('get', `/${id}`)).body).toMatchObject({ outcome: 'CLOSED', question: null })
  })
})
