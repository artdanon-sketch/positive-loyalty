import { randomUUID } from 'node:crypto'

import type { AdminSurvey } from '@positive/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { PrismaService } from '../../src/core/prisma.service'
import { SurveyBackgroundService } from '../../src/surveys/survey-background.service'

import {
  addGuest,
  as,
  DAY,
  draft,
  HOUR,
  type Network,
  network,
  openStand,
  question,
  type Stand,
} from './surveys-context'

/** Опросы в бэк-офисе: кто что может и что фиксирует запуск. docs/02, раздел 5.22. */

let stand: Stand
let owner: PrismaService

beforeAll(async () => {
  stand = await openStand()
  owner = stand.owner
}, 60_000)

afterAll(() => stand.close())

const ownerOf = ({ venues, person }: Network, at = 0) =>
  as(stand, venues[at]!.tenantId, 'OWNER', venues[at]!.staffId, person)

const manager = async (tenantId: string, role: 'MANAGER' | 'CASHIER' = 'MANAGER') => {
  const { id } = await owner.staff.create({
    data: { tenantId, role, displayName: 'Сотрудник', email: `${randomUUID()}@t.test` },
  })
  return as(stand, tenantId, role, id)
}

const codeOf = (response: { body: unknown }): unknown =>
  (response.body as { error?: { code?: string } }).error?.code

const survey = (response: { body: unknown }): AdminSurvey => response.body as AdminSurvey

const reachable = async (guestId: string): Promise<string> => {
  await owner.guestIdentity.create({
    data: { guestId, provider: 'TELEGRAM', externalId: randomUUID() },
  })
  return guestId
}

const invited = (surveyId: string) =>
  owner.surveyRecipient.findMany({ where: { surveyId }, orderBy: { guestId: 'asc' } })

const certificate = async (
  tenantId: string,
  { totalQty, status = 'LIVE' }: { totalQty?: number; status?: 'LIVE' | 'PAUSED' } = {},
): Promise<string> =>
  (
    await owner.offer.create({
      data: {
        tenantId,
        type: 'GIFT_CARD',
        status,
        visibility: 'VENUE_ONLY',
        audience: {},
        schedule: {},
        limits: totalQty === undefined ? {} : { totalQty },
        reward: {
          kind: 'CERTIFICATE',
          value: { kind: 'FIXED_OFF', amount: 12_000 },
          validityDays: 30,
        },
        i18n: { title: { ru: 'Скидка ฿120' } },
      },
      select: { id: true },
    })
  ).id

describe('Кто что может', () => {
  it('МЕНЕДЖЕР ГОТОВИТ, ЗАПУСКАЕТ ВЛАДЕЛЕЦ, КАССИР НЕ ВИДИТ', async () => {
    const net = await network(owner, 1)
    const { tenantId } = net.venues[0]!
    await reachable(await addGuest(owner, [tenantId]))
    const asManager = await manager(tenantId)
    const asCashier = await manager(tenantId, 'CASHIER')

    const created = await asManager('post', '', draft([tenantId]))
    expect(created.status).toBe(201)
    expect(survey(created).can).toEqual({ edit: true, launch: false, stop: false, copy: true })
    const { id, version } = survey(created)

    expect((await asManager('post', `/${id}/launch`, { version })).status).toBe(403)
    expect((await asCashier('get', '')).status).toBe(403)
    expect((await asCashier('post', '', draft([tenantId]))).status).toBe(403)
    expect((await owner.survey.findUniqueOrThrow({ where: { id } })).status).toBe('DRAFT')

    const launched = await ownerOf(net)('post', `/${id}/launch`, { version })
    expect(launched.status).toBe(200)
    expect(survey(launched)).toMatchObject({
      status: 'RUNNING',
      counts: { willReceive: 1, sent: 0, started: 0 },
    })
    expect((await asManager('post', `/${id}/stop`)).status).toBe(403)
    expect(
      (await asManager('post', `/${id}/extend`, { endsAt: new Date(Date.now() + 9 * DAY) })).status,
    ).toBe(403)
  })

  it('ЧУЖОЙ ОПРОС И ЧУЖОЕ ЗАВЕДЕНИЕ — 404, А НЕ «НЕТ ПРАВ»', async () => {
    const mine = await network(owner, 1)
    const foreign = await network(owner, 1)
    const created = await ownerOf(foreign)('post', '', draft([foreign.venues[0]!.tenantId]))
    const { id } = survey(created)
    const me = ownerOf(mine)

    expect((await me('get', `/${id}`)).status).toBe(404)
    expect(
      (await me('put', `/${id}`, { ...draft([mine.venues[0]!.tenantId]), version: 1 })).status,
    ).toBe(404)
    expect((await me('post', `/${id}/copy`)).status).toBe(404)
    expect((await me('post', `/${id}/launch`, { version: 1 })).status).toBe(404)
    expect((await me('post', '', draft([foreign.venues[0]!.tenantId]))).status).toBe(404)
    expect((await me('get', '')).body).toEqual({ items: [] })
  })

  it('МЕНЕДЖЕР ОДНОГО ВИДИТ ОПРОС СЕТИ СО СВОИМИ ЧИСЛАМИ, НО НЕ МЕНЯЕТ', async () => {
    const net = await network(owner, 2)
    const [kefir, thai] = net.venues.map((venue) => venue.tenantId) as [string, string]
    await reachable(await addGuest(owner, [kefir]))
    await reachable(await addGuest(owner, [thai]))
    await reachable(await addGuest(owner, [thai]))
    const { id } = survey(await ownerOf(net)('post', '', draft([kefir, thai])))
    const asManager = await manager(kefir)

    const seen = survey(await asManager('get', `/${id}`))
    expect(seen.venues.map((venue) => venue.tenantId)).toEqual([kefir])
    expect(seen.can.edit).toBe(false)
    const edit = await asManager('put', `/${id}`, { ...draft([kefir]), version: 1 })
    expect([edit.status, codeOf(edit)]).toEqual([403, 'SURVEY_OTHER_VENUES'])
    expect((await asManager('post', `/${id}/copy`)).status).toBe(403)

    await ownerOf(net)('post', `/${id}/launch`, { version: 1 })
    expect(survey(await asManager('get', `/${id}`)).counts.willReceive).toBe(1)
    expect(survey(await ownerOf(net, 1)('get', `/${id}`)).counts.willReceive).toBe(3)
  })

  it('ВЛАДЕЛЕЦ ПО ПАРОЛЮ (БЕЗ СЕТИ) ОПРОС СЕТИ НЕ ЗАПУСТИТ', async () => {
    const net = await network(owner, 2)
    const ids = net.venues.map((venue) => venue.tenantId)
    await reachable(await addGuest(owner, ids))
    const { id } = survey(await ownerOf(net)('post', '', draft(ids)))
    const alone = as(stand, ids[0]!, 'OWNER', net.venues[0]!.staffId)

    expect((await alone('post', `/${id}/launch`, { version: 1 })).status).toBe(403)
    expect(await invited(id)).toHaveLength(0)
  })
})

describe('Черновик', () => {
  it('СОХРАНЯЕТСЯ НЕДОПИСАННЫМ, НО НЕ ЗАПУСКАЕТСЯ', async () => {
    const net = await network(owner, 1)
    const me = ownerOf(net)
    const created = await me(
      'post',
      '',
      draft([net.venues[0]!.tenantId], { questions: [question('')], endsAt: null }),
    )
    expect(created.status).toBe(201)

    const launch = await me('post', `/${survey(created).id}/launch`, { version: 1 })
    expect([launch.status, codeOf(launch)]).toEqual([400, 'SURVEY_NOT_READY'])
    const { details } = (launch.body as { error: { details: unknown } }).error
    expect(details).toEqual({
      problems: [{ code: 'QUESTION_EMPTY', question: 0 }, { code: 'END_MISSING' }],
    })
  })

  it('ПРАВИТ ЦЕЛИКОМ: ВОПРОСЫ, ЗАВЕДЕНИЯ, ПОДАРОК; СТАРАЯ ВЕРСИЯ НЕ ЗАТИРАЕТ НОВУЮ', async () => {
    const net = await network(owner, 2)
    const [kefir, thai] = net.venues.map((venue) => venue.tenantId) as [string, string]
    const me = ownerOf(net)
    const { id } = survey(await me('post', '', draft([kefir])))
    const next = draft([thai], { title: 'Новое', questions: [question('Один')], gift: null })

    const updated = survey(await me('put', `/${id}`, { ...next, version: 1 }))
    expect(updated).toMatchObject({ title: 'Новое', version: 2, gift: null, maxCost: null })
    expect(updated.questions).toHaveLength(1)
    expect(updated.venues.map((venue) => venue.tenantId)).toEqual([thai])
    // Ушло из опроса — менеджер того заведения его больше не видит.
    expect((await (await manager(kefir))('get', '')).body).toEqual({ items: [] })

    const stale = await me('put', `/${id}`, { ...draft([kefir]), version: 1 })
    expect([stale.status, codeOf(stale)]).toEqual([409, 'SURVEY_CHANGED'])
  })

  it('ВЛАДЕЛЕЦ ЗАПУСКАЕТ РОВНО ТО, ЧТО ВИДЕЛ: ПОПРАВИЛИ — 409', async () => {
    const net = await network(owner, 1)
    const { tenantId } = net.venues[0]!
    await reachable(await addGuest(owner, [tenantId]))
    const asManager = await manager(tenantId)
    const { id } = survey(await asManager('post', '', draft([tenantId])))
    await asManager('put', `/${id}`, {
      ...draft([tenantId], { gift: { kind: 'POINTS', amount: 5_000, limit: 1_000 } }),
      version: 1,
    })

    const launch = await ownerOf(net)('post', `/${id}/launch`, { version: 1 })
    expect([launch.status, codeOf(launch)]).toEqual([409, 'SURVEY_CHANGED'])
    expect(await invited(id)).toHaveLength(0)
  })

  it('КОПИЯ — НОВЫЙ ЧЕРНОВИК С ТЕМИ ЖЕ ВОПРОСАМИ, БЕЗ СРОКА И ОТВЕТОВ', async () => {
    const net = await network(owner, 1)
    const { tenantId } = net.venues[0]!
    await reachable(await addGuest(owner, [tenantId]))
    const me = ownerOf(net)
    const source = survey(await me('post', '', draft([tenantId])))
    await me('post', `/${source.id}/launch`, { version: 1 })

    const copy = survey(await me('post', `/${source.id}/copy`))
    expect(copy).toMatchObject({ status: 'DRAFT', endsAt: null, gift: source.gift })
    expect(copy.questions).toEqual(source.questions)
    expect(copy.counts.willReceive).toBe(0)
  })
})

describe('Запуск', () => {
  it('ДВА НАЖАТИЯ РАЗОМ — ОДИН ЗАПУСК; ЗАПУЩЕННЫЙ УЖЕ НЕ ПРАВИТСЯ', async () => {
    const net = await network(owner, 1)
    const { tenantId } = net.venues[0]!
    await reachable(await addGuest(owner, [tenantId]))
    const me = ownerOf(net)
    const { id } = survey(await me('post', '', draft([tenantId])))

    const both = await Promise.all([1, 2].map(() => me('post', `/${id}/launch`, { version: 1 })))
    expect(both.some((response) => response.status === 200)).toBe(true)
    expect(both.every((response) => [200, 409].includes(response.status))).toBe(true)
    // Ответ потерялся, владелец нажал ещё раз — тот же опрос, а не ошибка.
    expect((await me('post', `/${id}/launch`, { version: 1 })).status).toBe(200)

    expect(await invited(id)).toHaveLength(1)
    const edit = await me('put', `/${id}`, { ...draft([tenantId]), version: 1 })
    expect([edit.status, codeOf(edit)]).toEqual([409, 'SURVEY_CHANGED'])
  })

  it('ГОСТЬ ДВУХ ЗАВЕДЕНИЙ — ОДНО ПРИГЛАШЕНИЕ; ОТКАЗАВШИЕСЯ И КОНТРОЛЬНЫЕ — НИ ОДНОГО', async () => {
    const net = await network(owner, 2)
    const [kefir, thai] = net.venues.map((venue) => venue.tenantId) as [string, string]
    const both = await reachable(await addGuest(owner, [kefir, thai]))
    const silent = await addGuest(owner, [kefir])
    const optedOut = await reachable(await addGuest(owner, [thai]))
    await owner.guest.update({ where: { id: optedOut }, data: { surveysOptOut: true } })
    const stopped = await reachable(await addGuest(owner, [kefir]))
    await owner.guestDialog.create({
      data: {
        tenantId: kefir,
        guestId: stopped,
        lastMessageAt: new Date(),
        lastAuthor: 'GUEST',
        stoppedAt: new Date(),
      },
    })
    await reachable(await addGuest(owner, [kefir], { isControlGroup: true }))
    const me = ownerOf(net)

    const preview = await me('post', '/preview', {
      venueIds: [kefir, thai],
      audience: {},
      withGift: true,
    })
    expect(preview.body).toEqual({
      found: 5,
      willReceive: 1,
      tired: 0,
      unreachable: 1,
      optedOut: 2,
      control: 1,
    })

    const { id } = survey(await me('post', '', draft([kefir, thai])))
    await me('post', `/${id}/launch`, { version: 1 })
    const rows = await invited(id)
    expect(new Map(rows.map((row) => [row.guestId, row.delivery]))).toEqual(
      new Map([
        [both, 'PENDING'],
        [silent, 'SKIPPED_NO_CHANNEL'],
      ]),
    )
  })

  it('УСТАЛОСТЬ ОБЩАЯ С РАССЫЛКАМИ: ДВЕ РАССЫЛКИ И ДВА ОПРОСА — ПРЕДЕЛ', async () => {
    const net = await network(owner, 1)
    const { tenantId } = net.venues[0]!
    const guestId = await reachable(await addGuest(owner, [tenantId]))
    const sent = { tenantId, guestId, delivery: 'SENT' as const, sentAt: new Date() }
    for (let i = 0; i < 2; i += 1) {
      await owner.broadcast.create({
        data: {
          tenantId,
          title: 'Р',
          text: 'Текст',
          audience: {},
          sendAt: new Date(),
          recipients: { create: [sent] },
        },
      })
      const past = survey(await ownerOf(net)('post', '', draft([tenantId])))
      await owner.surveyRecipient.create({ data: { ...sent, surveyId: past.id } })
    }

    const preview = await ownerOf(net)('post', '/preview', {
      venueIds: [tenantId],
      audience: {},
      withGift: false,
    })
    expect(preview.body).toMatchObject({ found: 1, willReceive: 0, tired: 1 })
  })

  it('НИКОГО НЕ НАШЛИ — ОПРОС ОСТАЛСЯ ЧЕРНОВИКОМ', async () => {
    const net = await network(owner, 1)
    const me = ownerOf(net)
    const { id } = survey(await me('post', '', draft([net.venues[0]!.tenantId])))
    const launch = await me('post', `/${id}/launch`, { version: 1 })
    expect([launch.status, codeOf(launch)]).toEqual([400, 'SURVEY_NOBODY'])
    expect(survey(await me('get', `/${id}`)).status).toBe('DRAFT')
  })

  it('СЕРТИФИКАТЫ: ЦЕНА ПО САМОМУ ДОРОГОМУ, ЧУЖОЙ И ВЫКЛЮЧЕННЫЙ НЕ ПРОХОДЯТ, ОСТАТКА ДОЛЖНО ХВАТИТЬ', async () => {
    const net = await network(owner, 1)
    const { tenantId } = net.venues[0]!
    await reachable(await addGuest(owner, [tenantId]))
    const me = ownerOf(net)
    const withGift = (certificateId: string, limit: number) =>
      draft([tenantId], {
        gift: { kind: 'CERTIFICATE', certificates: [{ tenantId, certificateId }], limit },
      })

    const small = await certificate(tenantId, { totalQty: 5 })
    const options = await me('get', '/options')
    expect(options.body).toMatchObject({
      canLaunch: true,
      venues: [{ tenantId, certificates: [{ id: small, cost: 12_000, left: 5 }] }],
    })

    const tooMany = survey(await me('post', '', withGift(small, 6)))
    expect(tooMany).toMatchObject({ maxCost: 72_000, giftTitle: 'Скидка ฿120' })
    const short = await me('post', `/${tooMany.id}/launch`, { version: 1 })
    expect([short.status, codeOf(short)]).toEqual([400, 'CERTIFICATES_NOT_ENOUGH'])

    const fits = survey(await me('post', '', withGift(small, 5)))
    expect((await me('post', `/${fits.id}/launch`, { version: 1 })).status).toBe(200)

    const off = survey(
      await me('post', '', withGift(await certificate(tenantId, { status: 'PAUSED' }), 1)),
    )
    expect(codeOf(await me('post', `/${off.id}/launch`, { version: 1 }))).toBe(
      'CERTIFICATE_NOT_FOUND',
    )

    const foreign = await certificate((await network(owner, 1)).venues[0]!.tenantId)
    expect(codeOf(await me('post', '', withGift(foreign, 1)))).toBe('CERTIFICATE_NOT_FOUND')
  })

  it('НА ДАТУ — НАЗНАЧЕН; СРОК МЕНЯЕТСЯ И ПОСЛЕ ЗАПУСКА, ОСТАНОВКА ПОВТОРЯЕТСЯ БЕЗ ОШИБКИ', async () => {
    const net = await network(owner, 1)
    const { tenantId } = net.venues[0]!
    await reachable(await addGuest(owner, [tenantId]))
    const me = ownerOf(net)
    const startsAt = new Date(Date.now() + HOUR).toISOString()
    const { id } = survey(await me('post', '', draft([tenantId], { sendMode: 'AT', startsAt })))

    const launched = survey(await me('post', `/${id}/launch`, { version: 1 }))
    expect(launched).toMatchObject({ status: 'SCHEDULED', startsAt })

    const endsAt = new Date(Date.now() + 10 * DAY).toISOString()
    expect(survey(await me('post', `/${id}/extend`, { endsAt })).endsAt).toBe(endsAt)
    const past = new Date(Date.now() - DAY).toISOString()
    expect((await me('post', `/${id}/extend`, { endsAt: past })).status).toBe(400)

    expect(survey(await me('post', `/${id}/stop`)).status).toBe('STOPPED')
    const again = await me('post', `/${id}/stop`)
    expect(again.status).toBe(200)
    expect(codeOf(await me('post', `/${id}/extend`, { endsAt }))).toBe('SURVEY_CHANGED')
    await stand.app.get(SurveyBackgroundService).tick(new Date(Date.now() + 2 * HOUR))
    expect(survey(await me('get', `/${id}`)).status).toBe('STOPPED')

    const actions = await owner.auditLog.findMany({
      where: { entityId: id },
      orderBy: { occurredAt: 'asc' },
      select: { action: true },
    })
    expect(actions.map((row) => row.action)).toEqual([
      'SURVEY_SAVED',
      'SURVEY_LAUNCHED',
      'SURVEY_EXTENDED',
      'SURVEY_STOPPED',
    ])
  })
})
