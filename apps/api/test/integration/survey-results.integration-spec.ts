import { randomUUID } from 'node:crypto'

import type { AdminSurvey, SurveyAnswersPage, SurveyResults } from '@positive/contracts'
import { afterAll, beforeAll, expect, it } from 'vitest'

import { SurveyAnswersService } from '../../src/surveys/survey-answers.service'

import {
  addGuest,
  as,
  draft,
  type Network,
  network,
  openStand,
  question,
  type Stand,
} from './surveys-context'

/** Итоги опроса сети: цифры, кто ответил и чего не видит соседнее заведение. docs/02, 5.22. */

let stand: Stand
let net: Network
let surveyId: string
let first: string
let second: string

const call = async <T>(who: ReturnType<typeof as>, path: string, status = 200): Promise<T> => {
  const response = await who('get', `/${surveyId}${path}`)
  expect(response.status).toBe(status)
  return response.body as T
}

const ownerAll = () =>
  as(stand, net.venues[0]!.tenantId, 'OWNER', net.venues[0]!.staffId, net.person)

const managerOf = async (tenantId: string) => {
  const { id } = await stand.owner.staff.create({
    data: { tenantId, role: 'MANAGER', displayName: 'М', email: `${randomUUID()}@t.test` },
  })
  return as(stand, tenantId, 'MANAGER', id)
}

beforeAll(async () => {
  stand = await openStand()
  net = await network(stand.owner, 2)
  first = net.venues[0]!.tenantId
  second = net.venues[1]!.tenantId

  const guests = [
    await addGuest(stand.owner, [first]),
    await addGuest(stand.owner, [first]),
    await addGuest(stand.owner, [second]),
  ]
  const created = await ownerAll()(
    'post',
    '',
    draft([first, second], {
      gift: null,
      questions: [
        { kind: 'RATING', allowOwn: false, texts: { ru: 'Оценка?' }, options: [] },
        { ...question('Что понравилось?'), kind: 'MULTI', allowOwn: true },
      ],
    }),
  )
  surveyId = (created.body as AdminSurvey).id
  expect((await ownerAll()('post', `/${surveyId}/launch`, { version: 1 })).status).toBe(200)

  const answers = stand.app.get(SurveyAnswersService)
  await answers.answer(guests[0]!, surveyId, { position: 0, rating: 5 })
  await answers.answer(guests[0]!, surveyId, { position: 1, optionIds: [1, 2], text: 'Морс' })
  // Второй бросил после первого вопроса — на него он всё же ответил.
  await answers.answer(guests[1]!, surveyId, { position: 0, rating: 2 })
  await answers.answer(guests[2]!, surveyId, { position: 0, rating: 2 })
  await answers.answer(guests[2]!, surveyId, { position: 1, text: 'Окрошка' })
}, 60_000)

afterAll(() => stand.close())

it('владелец сети видит ответы всех заведений вместе', async () => {
  const { questions } = await call<SurveyResults>(ownerAll(), '/results')

  expect(questions[0]).toMatchObject({ answers: 3, average: 3, own: 0 })
  expect(questions[0]?.rows).toEqual([
    { value: 5, count: 1 },
    { value: 4, count: 0 },
    { value: 3, count: 0 },
    { value: 2, count: 2 },
    { value: 1, count: 0 },
  ])
  expect(questions[1]).toEqual({
    answers: 2,
    average: null,
    rows: [
      { value: 1, count: 1 },
      { value: 2, count: 1 },
    ],
    own: 2,
  })
})

it('менеджер видит только гостей своего заведения', async () => {
  const mine = await managerOf(second)
  const { questions } = await call<SurveyResults>(mine, '/results')
  expect(questions[0]).toMatchObject({ answers: 1, average: 2 })

  const own = await call<SurveyAnswersPage>(mine, '/answers?own=1')
  expect(own.total).toBe(1)
  expect(own.items.map((item) => item.text)).toEqual(['Окрошка'])
})

it('чужое заведение не видит ни итогов, ни ответов', async () => {
  const [stranger] = (await network(stand.owner, 1)).venues
  const other = as(stand, stranger!.tenantId, 'OWNER', stranger!.staffId)
  await call(other, '/results', 404)
  await call(other, '/answers', 404)
})

it('кто так ответил: по оценке, по варианту и страницами', async () => {
  const low = await call<SurveyAnswersPage>(ownerAll(), '/answers?question=0&value=2')
  expect(low.total).toBe(2)
  expect(new Set(low.items.map((item) => item.venue)).size).toBe(2)
  expect(low.items.every((item) => item.rating === 2 && item.guestName === 'Гость')).toBe(true)

  const option = await call<SurveyAnswersPage>(ownerAll(), '/answers?question=1&value=2')
  expect(option.items.map((item) => item.text)).toEqual(['Морс'])

  const rest = await call<SurveyAnswersPage>(ownerAll(), '/answers?question=0&value=2&offset=1')
  expect(rest.items.map((item) => item.id)).toEqual([low.items[1]?.id])
  expect(rest.total).toBe(2)

  await call(ownerAll(), '/answers?value=2', 400)
})
