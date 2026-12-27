import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { PosConfig, PosVisitCard, zonedMoment } from '@positive/contracts'
import type {
  GuestVisitCardResult,
  GuestWallet,
  PosVisitGuest,
  VisitActivity,
  VisitMarkResult,
  VisitService,
} from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signAccessToken, signGuestToken } from '../../src/common/tenant/access-token'
import { localDay } from '../../src/common/time/local-day'
import { PrismaService } from '../../src/core/prisma.service'
import { VisitCardService } from '../../src/core/visit-card.service'
import { FcmService } from '../../src/identity/fcm.service'
import { PointsNoticeService } from '../../src/identity/points-notice.service'
import { TelegramBotService } from '../../src/identity/telegram-bot.service'

import { createMembershipFixture } from './ledger-test-context'

/**
 * Карточка посещений «9 массажей — 10-й в подарок». docs/02, раздел 3.13.
 *
 * Приложение поднято под РОЛЬЮ ПРИЛОЖЕНИЯ, как в бою: под владельцем базы политики RLS не
 * действуют, и чужие строки были бы видны. Telegram и Firebase подменены.
 */

const SECRET = 'visit-card-secret-not-used-anywhere-else'
const TZ = 'Asia/Bangkok'

let app: INestApplication
let owner: PrismaService
let asApp: PrismaService
let visits: VisitCardService
let notices: PointsNoticeService

type Send = (chatId: string, text: string, ...rest: readonly unknown[]) => Promise<number>
const telegram = vi.fn<Send>()

const http = () => request(app.getHttpServer() as Server)
const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`]
const NOON = (): Date =>
  zonedMoment(localDay(TZ, new Date()).toISOString().slice(0, 10), 12 * 60, TZ)

const text = (en: string, ru = '') => ({ ru, en, th: '' })
const option = (minutes: number, price: number) => ({
  key: String(minutes),
  minutes,
  label: null,
  price,
})

const openVenue = async (settings: Record<string, unknown> | null = {}) => {
  const fixture = await createMembershipFixture(owner)
  const { tenantId, guestId } = fixture
  await owner.guest.update({ where: { id: guestId }, data: { displayName: 'Анна' } })
  await owner.guestIdentity.create({
    data: { guestId, provider: 'TELEGRAM', externalId: `tg-${guestId}` },
  })
  const staff = async (role: 'CASHIER' | 'MANAGER') =>
    (
      await owner.staff.create({
        data: { tenantId, role, displayName: role },
        select: { id: true },
      })
    ).id
  const master = await staff('CASHIER')
  const other = await staff('CASHIER')
  const manager = await staff('MANAGER')
  const token = (actorId: string | null, role: 'CASHIER' | 'MANAGER' | 'OWNER' | 'POS_LINK') =>
    signAccessToken({ tenantId, actorId, role }, SECRET)

  if (settings !== null) {
    await owner.visitCard.create({ data: { tenantId, withPoints: false, ...settings } })
  }
  const service = async (name: string, ru: string, counts = true) =>
    (
      await owner.visitService.create({
        data: {
          tenantId,
          section: text('Massage'),
          name: text(name, ru),
          options: [option(60, 30_000), option(90, 50_000)],
          counts,
        },
        select: { id: true },
      })
    ).id

  return {
    ...fixture,
    thai: await service('Traditional Thai', 'Традиционный тайский массаж'),
    oil: await service('Oil Massage', 'Масляный массаж'),
    scrub: await service('Body Scrub', 'Скраб', false),
    master: token(master, 'CASHIER'),
    masterId: master,
    other: token(other, 'CASHIER'),
    manager: token(manager, 'MANAGER'),
    owner: token(null, 'OWNER'),
    link: token(null, 'POS_LINK'),
    guest: signGuestToken({ guestId }, SECRET),
  }
}
type Venue = Awaited<ReturnType<typeof openVenue>>

const post = (token: string, path: string, body: object = {}, key: string = randomUUID()) =>
  http()
    .post(`/v1${path}`)
    .set(...bearer(token))
    .set('Idempotency-Key', key)
    .send(body)

const markRaw = (
  venue: Venue,
  serviceId: string,
  minutes = 60,
  key?: string,
  membershipId = venue.membershipId,
) =>
  post(
    venue.master,
    '/pos/visit-card/marks',
    { membershipId, serviceId, optionKey: String(minutes) },
    key,
  )

const mark = async (
  venue: Venue,
  serviceId: string,
  minutes = 60,
  key?: string,
): Promise<VisitMarkResult> => {
  const response = await markRaw(venue, serviceId, minutes, key)
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body as VisitMarkResult
}

/** Несколько отметок подряд; возвращает последнюю. */
const marks = async (venue: Venue, ...services: readonly string[]): Promise<VisitMarkResult> => {
  let last: VisitMarkResult | undefined
  for (const service of services) {
    last = await mark(venue, service)
  }
  if (last === undefined) throw new Error('Нужна хотя бы одна отметка')
  return last
}

const times = (count: number, service: string): string[] => Array<string>(count).fill(service)

const state = async (venue: Venue): Promise<PosVisitGuest> =>
  (
    await http()
      .get(`/v1/pos/visit-card/guests/${venue.membershipId}`)
      .set(...bearer(venue.master))
      .expect(200)
  ).body as PosVisitGuest

const cardOf = async (token: string, tenantId: string): Promise<GuestVisitCardResult> =>
  (
    await http()
      .get(`/v1/guest/venues/${tenantId}/visit-card`)
      .set(...bearer(token))
      .expect(200)
  ).body as GuestVisitCardResult

const codeOf = (response: { body: unknown }): string =>
  (response.body as { error: { code: string } }).error.code

const firstGift = (guest: PosVisitGuest) => {
  const [gift] = guest.gifts
  if (gift === undefined) throw new Error('Подарка нет')
  return gift
}

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  process.env['GUEST_APP_URL'] = 'https://guest.test'
  const ownerUrl = process.env['DATABASE_URL']
  const appUrl = process.env['DATABASE_URL_TEST_APP_ROLE']
  if (appUrl === undefined) {
    throw new Error('Нужна DATABASE_URL_TEST_APP_ROLE: без роли приложения тест проверяет не то')
  }

  owner = new PrismaService()
  process.env['DATABASE_URL'] = appUrl
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TelegramBotService)
      .useValue({ enabled: true, api: { sendMessage: telegram, sendMessageWithCard: telegram } })
      .overrideProvider(FcmService)
      .useValue({ enabled: false, send: vi.fn() })
      .compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('v1')
    await app.init()
  } finally {
    process.env['DATABASE_URL'] = ownerUrl
  }
  asApp = app.get(PrismaService)
  visits = app.get(VisitCardService)
  notices = app.get(PointsNoticeService)
})

beforeEach(() => {
  telegram.mockReset()
  telegram.mockResolvedValue(1)
})

afterAll(async () => {
  await app.close()
  await owner.onApplicationShutdown()
})

describe('отметки и подарок', () => {
  it('девятый массаж приносит подарок — тот, которого было больше', async () => {
    const venue = await openVenue()
    const eighth = await marks(venue, ...times(4, venue.oil), ...times(4, venue.thai))
    expect(eighth.gift).toBeNull()
    expect(eighth.guest).toMatchObject({ needed: 9, done: 8, gifts: [] })

    const ninth = await mark(venue, venue.thai)
    expect(ninth.gift?.item).toMatchObject({ serviceId: venue.thai, minutes: 60, price: 30_000 })
    expect(ninth.guest).toMatchObject({ done: 0, leader: null })
    expect(ninth.guest.gifts).toHaveLength(1)
  })

  it('поровну — дарим тот, что был позже', async () => {
    const venue = await openVenue({ needed: 4 })
    const last = await marks(venue, venue.thai, venue.oil, venue.thai, venue.oil)
    expect(last.gift?.item.serviceId).toBe(venue.oil)
  })

  it('60 и 90 минут — разные, а при счёте по виду — одно', async () => {
    const strict = await openVenue({ needed: 5 })
    const loose = await openVenue({ needed: 5, countBy: 'SERVICE' })
    for (const venue of [strict, loose]) {
      await mark(venue, venue.thai, 90)
      await mark(venue, venue.thai, 60)
      await mark(venue, venue.thai, 60)
      await mark(venue, venue.oil, 60)
    }
    // strict: тайский 60 — два, масло — два, масло позже. loose: тайского три.
    expect((await mark(strict, strict.oil)).gift?.item.serviceId).toBe(strict.oil)
    expect((await mark(loose, loose.oil)).gift?.item).toMatchObject({
      serviceId: loose.thai,
      minutes: 60,
    })
  })

  it('повтор с тем же ключом второй отметки не ставит, даже одновременный', async () => {
    const venue = await openVenue()
    const key = randomUUID()
    const answers = await Promise.all([1, 2, 3].map(() => markRaw(venue, venue.thai, 60, key)))
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200])
    const bodies = answers.map(({ body }) => body as VisitMarkResult)
    expect(bodies.filter(({ replayed }) => !replayed)).toHaveLength(1)
    expect((await state(venue)).done).toBe(1)

    const other = await markRaw(venue, venue.oil, 60, key)
    expect([other.status, codeOf(other)]).toEqual([409, 'IDEMPOTENCY_KEY_REUSED'])
  })

  it('повтор девятой отметки возвращает тот же подарок', async () => {
    const venue = await openVenue({ needed: 2 })
    await mark(venue, venue.thai)
    const key = randomUUID()
    const first = await mark(venue, venue.thai, 60, key)
    const again = await mark(venue, venue.thai, 60, key)
    expect(again).toMatchObject({ replayed: true, gift: { id: first.gift?.id } })
    expect(await owner.visitGift.count({ where: { tenantId: venue.tenantId } })).toBe(1)
  })

  it('две девятые отметки разом — один подарок и одна отметка в новой карточке', async () => {
    const venue = await openVenue({ needed: 3 })
    await marks(venue, venue.thai, venue.thai)
    const both = await Promise.all([markRaw(venue, venue.oil), markRaw(venue, venue.thai)])
    expect(both.map(({ status }) => status)).toEqual([200, 200])
    expect(await state(venue)).toMatchObject({ done: 1, gifts: [expect.anything()] })
  })

  it('скраб, чужая услуга, неизвестная длительность и запрос без ключа — отказ', async () => {
    const venue = await openVenue()
    const foreign = await openVenue()
    expect((await markRaw(venue, venue.scrub)).status).toBe(404)
    expect((await markRaw(venue, foreign.thai)).status).toBe(404)
    expect((await markRaw(venue, venue.thai, 45)).status).toBe(404)
    const bare = await http()
      .post('/v1/pos/visit-card/marks')
      .set(...bearer(venue.master))
      .send({ membershipId: venue.membershipId, serviceId: venue.thai, optionKey: '60' })
    expect([bare.status, codeOf(bare)]).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED'])
    expect((await state(venue)).done).toBe(0)
  })

  it('касса получает только то, что отмечают, а скраб — отдельно, одним названием', async () => {
    const venue = await openVenue()
    const till = await http()
      .get('/v1/pos/visit-card')
      .set(...bearer(venue.master))
      .expect(200)
    const { services, notCounted } = PosVisitCard.parse(till.body)
    expect(services.map(({ id }) => id)).not.toContain(venue.scrub)
    expect(services.every(({ counts }) => counts)).toBe(true)
    const scrub = await owner.visitService.findUniqueOrThrow({ where: { id: venue.scrub } })
    expect(notCounted).toEqual([scrub.name])

    // То же самое правила кассы: без баллов суммы чека нет. С баллами — есть.
    const visitsOnly = async (): Promise<boolean> => {
      const answer = await http()
        .get('/v1/pos/config')
        .set(...bearer(venue.master))
        .expect(200)
      return PosConfig.parse(answer.body).visitsOnly
    }
    await owner.visitCard.update({
      where: { tenantId: venue.tenantId },
      data: { withPoints: false },
    })
    expect(await visitsOnly()).toBe(true)
    await owner.visitCard.update({
      where: { tenantId: venue.tenantId },
      data: { withPoints: true },
    })
    expect(await visitsOnly()).toBe(false)
  })

  it('без баллов отметка считается визитом, отмена его снимает', async () => {
    const venue = await openVenue()
    const { guest } = await mark(venue, venue.thai)
    const read = () =>
      owner.membership.findUniqueOrThrow({
        where: { id: venue.membershipId },
        select: { visitsTotal: true, lastVisitAt: true, pointsBalance: true },
      })
    expect(await read()).toMatchObject({ visitsTotal: 1, pointsBalance: 0 })
    expect((await read()).lastVisitAt).not.toBeNull()
    await post(venue.master, `/pos/visit-card/marks/${guest.marks[0]?.id ?? ''}/void`).expect(200)
    expect((await read()).visitsTotal).toBe(0)

    const paid = await openVenue({ withPoints: true })
    await mark(paid, paid.thai)
    const member = await owner.membership.findUniqueOrThrow({ where: { id: paid.membershipId } })
    // Там, где есть чеки, визит считает чек.
    expect(member.visitsTotal).toBe(0)
  })
})

describe('выдача', () => {
  it('подарок выдаётся один раз и в новую карточку не идёт', async () => {
    const venue = await openVenue({ needed: 2 })
    const { guest } = await marks(venue, venue.thai, venue.thai)
    const gift = firstGift(guest)
    const path = `/pos/visit-card/gifts/${gift.id}/redeem`
    const key = randomUUID()

    const given = await post(venue.master, path, {}, key).expect(200)
    expect(given.body).toMatchObject({ replayed: false, guest: { done: 0, gifts: [] } })
    const again = await post(venue.master, path, {}, key).expect(200)
    expect(again.body).toMatchObject({ replayed: true })
    const second = await post(venue.other, path)
    expect([second.status, codeOf(second)]).toEqual([409, 'VISIT_GIFT_ALREADY_GIVEN'])
  })

  it('два планшета выдают разом — выдаёт один', async () => {
    const venue = await openVenue({ needed: 2 })
    const gift = firstGift((await marks(venue, venue.thai, venue.thai)).guest)
    const path = `/pos/visit-card/gifts/${gift.id}/redeem`
    const both = await Promise.all([post(venue.master, path), post(venue.other, path)])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
  })

  it('карточку выключили — отметок нет, а готовый подарок отдать можно', async () => {
    const venue = await openVenue({ needed: 2 })
    const gift = firstGift((await marks(venue, venue.thai, venue.thai)).guest)
    await http()
      .put('/v1/admin/visit-card')
      .set(...bearer(venue.owner))
      .send({ isActive: false, needed: 2, countBy: 'OPTION', withPoints: false })
      .expect(200)
    const refused = await markRaw(venue, venue.thai)
    expect([refused.status, codeOf(refused)]).toEqual([409, 'VISIT_CARD_OFF'])
    await post(venue.master, `/pos/visit-card/gifts/${gift.id}/redeem`).expect(200)
  })
})

describe('отмена', () => {
  const lastMark = (guest: PosVisitGuest): string => guest.marks[0]?.id ?? ''

  it('девятую отменили после подарка — подарок снят, восемь на месте', async () => {
    const venue = await openVenue()
    const { guest, gift } = await marks(venue, ...times(9, venue.thai))
    const path = `/pos/visit-card/marks/${lastMark(guest)}/void`
    const after = (await post(venue.master, path).expect(200)).body as PosVisitGuest
    expect(after).toMatchObject({ done: 8, gifts: [] })

    const refused = await post(venue.master, `/pos/visit-card/gifts/${gift?.id ?? ''}/redeem`)
    expect([refused.status, codeOf(refused)]).toEqual([409, 'VISIT_GIFT_VOID'])

    // Повтор отмены ничего не меняет, след остаётся.
    await post(venue.master, path).expect(200)
    expect((await state(venue)).done).toBe(8)
    const row = await owner.visitMark.findUniqueOrThrow({ where: { id: lastMark(guest) } })
    expect(row).toMatchObject({ voidedBy: venue.masterId, giftId: null })
    expect(
      await owner.auditLog.count({
        where: { tenantId: venue.tenantId, action: 'VISIT_MARK_VOIDED' },
      }),
    ).toBe(1)

    expect((await mark(venue, venue.oil)).gift?.item.serviceId).toBe(venue.thai)
  })

  it('отметили ещё и отменили одну из подаренных — подарок собирается заново', async () => {
    const venue = await openVenue({ needed: 3 })
    const { guest } = await marks(venue, venue.thai, venue.thai, venue.oil, venue.oil)
    const oldest = guest.marks.at(-1)?.id ?? ''
    const after = (await post(venue.master, `/pos/visit-card/marks/${oldest}/void`).expect(200))
      .body as PosVisitGuest
    expect(after.done).toBe(0)
    expect(firstGift(after).item.serviceId).toBe(venue.oil)
  })

  it('подарок уже выдан — отметку не отменить', async () => {
    const venue = await openVenue({ needed: 2 })
    const { guest } = await marks(venue, venue.thai, venue.thai)
    await post(venue.master, `/pos/visit-card/gifts/${firstGift(guest).id}/redeem`).expect(200)
    const refused = await post(venue.manager, `/pos/visit-card/marks/${lastMark(guest)}/void`)
    expect([refused.status, codeOf(refused)]).toEqual([409, 'VISIT_GIFT_ALREADY_GIVEN'])
    expect((await state(venue)).marks.every(({ canVoid }) => !canVoid)).toBe(true)
  })

  it('кассир отменяет только своё и пятнадцать минут, менеджер — всегда', async () => {
    const venue = await openVenue()
    const { guest } = await mark(venue, venue.thai)
    const path = `/pos/visit-card/marks/${lastMark(guest)}/void`
    expect((await post(venue.other, path)).status).toBe(403)
    await owner.visitMark.update({
      where: { id: lastMark(guest) },
      data: { createdAt: new Date(Date.now() - 16 * 60_000) },
    })
    expect((await post(venue.master, path)).status).toBe(403)
    await post(venue.manager, path).expect(200)
  })
})

describe('слияние карт', () => {
  it('отметки и подарки складываются, девять вместе — подарок', async () => {
    const venue = await openVenue()
    await marks(venue, ...times(5, venue.thai))
    const second = await owner.guest.create({ data: { displayName: 'Анна' } })
    const card = await owner.membership.create({
      data: { guestId: second.id, tenantId: venue.tenantId },
    })
    for (let i = 0; i < 4; i += 1) {
      await markRaw(venue, venue.oil, 60, randomUUID(), card.id).expect(200)
    }

    await asApp.forTenant(venue.tenantId, (tx) =>
      visits.moveForMerge(
        tx,
        venue.tenantId,
        { guestId: second.id, membershipId: card.id },
        { guestId: venue.guestId, membershipId: venue.membershipId },
      ),
    )
    await owner.membership.update({
      where: { id: card.id },
      data: { mergedIntoId: venue.membershipId },
    })

    const after = await state(venue)
    expect(after.done).toBe(0)
    expect(firstGift(after).item.serviceId).toBe(venue.thai)
    // Планшет ещё держит старую карту: отметка ложится на основную.
    await markRaw(venue, venue.oil, 60, randomUUID(), card.id).expect(200)
    expect((await state(venue)).done).toBe(1)
  })
})

describe('кому что видно', () => {
  it('чужое заведение: ноль строк в базе и отказ в API', async () => {
    const venue = await openVenue({ needed: 2 })
    const stranger = await openVenue()
    const { guest } = await marks(venue, venue.thai, venue.thai)

    const seen = await asApp.forTenant(stranger.tenantId, async (tx) => [
      await tx.visitMark.count({ where: { tenantId: venue.tenantId } }),
      await tx.visitGift.count({ where: { tenantId: venue.tenantId } }),
      await tx.visitService.count({ where: { tenantId: venue.tenantId } }),
      await tx.visitCard.count({ where: { tenantId: venue.tenantId } }),
    ])
    expect(seen).toEqual([0, 0, 0, 0])
    expect(await asApp.visitMark.count()).toBe(0)

    const paths = [
      `/pos/visit-card/marks/${guest.marks[0]?.id ?? ''}/void`,
      `/pos/visit-card/gifts/${firstGift(guest).id}/redeem`,
    ]
    for (const path of paths) {
      expect((await post(stranger.manager, path)).status).toBe(404)
    }
    expect((await markRaw(stranger, stranger.thai, 60, undefined, venue.membershipId)).status).toBe(
      404,
    )
    await http()
      .get(`/v1/guest/venues/${venue.tenantId}/visit-card`)
      .set(...bearer(stranger.guest))
      .expect(404)
  })

  it('заведение без карточки: касса, гость и бэк-офис получают пустой ответ', async () => {
    const kefir = await openVenue(null)
    const till = await http()
      .get('/v1/pos/visit-card')
      .set(...bearer(kefir.master))
      .expect(200)
    expect(till.body as PosVisitCard).toEqual({ card: null, services: [] })
    expect(await cardOf(kefir.guest, kefir.tenantId)).toEqual({ card: null })
    const refused = await markRaw(kefir, kefir.thai)
    expect([refused.status, codeOf(refused)]).toEqual([409, 'VISIT_CARD_OFF'])
  })

  it('гость видит счёт, лидера и подарок', async () => {
    const venue = await openVenue({ needed: 3 })
    await marks(venue, venue.thai, venue.thai, venue.thai, venue.oil)
    const { card } = await cardOf(venue.guest, venue.tenantId)
    expect(card).toMatchObject({
      needed: 3,
      done: 1,
      isActive: true,
      withPoints: false,
      leader: { serviceId: venue.oil },
      tally: [{ count: 1, item: { serviceId: venue.oil } }],
      gifts: [{ item: { serviceId: venue.thai } }],
    })
  })

  it('ПЛИТКА КАРТЫ: СЧЁТ И ПОДАРКИ В КОШЕЛЬКЕ, И ТОЛЬКО ПО СПРОСУ', async () => {
    const venue = await openVenue({ needed: 3 })
    await marks(venue, venue.thai, venue.thai, venue.thai, venue.oil)
    const wallet = async (query: string, token = venue.guest) =>
      (
        (
          await http()
            .get(`/v1/guest/wallet?detail=2${query}`)
            .set(...bearer(token))
        ).body as GuestWallet
      ).memberships[0]

    expect((await wallet('&visits=1'))?.visits).toEqual({
      isActive: true,
      needed: 3,
      withPoints: false,
      done: 1,
      gifts: 1,
    })
    expect(await wallet('')).not.toHaveProperty('visits')
    const kefir = await openVenue(null)
    expect((await wallet('&visits=1', kefir.guest))?.visits).toBeNull()
  })

  it('роли: сервер кассы не отмечает, кассир не видит бэк-офиса, менеджер не меняет', async () => {
    const venue = await openVenue()
    const { master, manager, link, owner: boss } = venue
    const body = { isActive: true, needed: 5, countBy: 'OPTION', withPoints: false }
    const put = (token: string) =>
      http()
        .put('/v1/admin/visit-card')
        .set(...bearer(token))
        .send(body)
    const get = (token: string, path: string) =>
      http()
        .get(`/v1${path}`)
        .set(...bearer(token))

    expect((await get(link, '/pos/visit-card')).status).toBe(403)
    expect((await get(master, '/admin/visit-card')).status).toBe(403)
    expect((await get(manager, '/admin/visit-card')).status).toBe(200)
    expect((await put(manager)).status).toBe(403)
    expect((await put(boss)).body).toMatchObject({ card: { needed: 5 } })
    expect((await put(boss).send({ ...body, needed: 1 })).status).toBe(400)
  })
})

describe('бэк-офис', () => {
  it('у гостей есть баллы — убрать их вместе с балансом нельзя', async () => {
    const venue = await openVenue({ withPoints: true })
    const put = () =>
      http()
        .put('/v1/admin/visit-card')
        .set(...bearer(venue.owner))
        .send({ isActive: true, needed: 9, countBy: 'OPTION', withPoints: false })
    const balance = (pointsBalance: number) =>
      owner.membership.updateMany({ where: { tenantId: venue.tenantId }, data: { pointsBalance } })

    await balance(500)
    const refused = await put()
    expect([refused.status, codeOf(refused)]).toEqual([409, 'VISIT_CARD_HAS_POINTS'])
    await balance(0)
    expect((await put()).body).toMatchObject({ card: { withPoints: false } })
  })

  it('БАЛЛЫ ВЫКЛЮЧИЛИ — ВМЕСТЕ С НИМИ СТАВКИ, СТАТУСЫ И ПОДАРКИ БАЛЛАМИ', async () => {
    const venue = await openVenue({ withPoints: true })
    const settings = {
      baseEarnRate: 5,
      baseRedeemRate: 50,
      welcomeBonus: { enabled: true, amount: 5_000 },
      referral: { enabled: true, reward: 5_000 },
      ordering: { mode: 'EXTERNAL_LINK', url: 'https://siri.example' },
    }
    await owner.tenant.update({ where: { id: venue.tenantId }, data: { settings } })
    const put = (withPoints: boolean) =>
      http()
        .put('/v1/admin/visit-card')
        .set(...bearer(venue.owner))
        .send({ isActive: true, needed: 9, countBy: 'OPTION', withPoints })
        .expect(200)
    const now = async () =>
      (await owner.tenant.findUniqueOrThrow({ where: { id: venue.tenantId } })).settings

    await put(true)
    expect(await now()).toEqual(settings)
    await put(false)
    expect(await now()).toMatchObject({
      baseEarnRate: 0,
      baseRedeemRate: 0,
      tiers: [],
      welcomeBonus: { enabled: false },
      referral: { enabled: false },
      ordering: { mode: 'EXTERNAL_LINK', url: 'https://siri.example' },
    })
    // Прежние правила — в журнале.
    const log = await owner.auditLog.findFirstOrThrow({
      where: { tenantId: venue.tenantId, action: 'PROGRAM_CONFIG_CHANGED' },
    })
    expect(log.oldValue).toMatchObject({ baseEarnRate: 5, welcomeBonus: { amount: 5_000 } })
  })

  it('услугу добавили и переименовали — прошлая отметка помнит прежнее имя', async () => {
    const venue = await openVenue()
    const input = {
      section: text('Oil'),
      name: text('Aroma Oil'),
      options: [option(60, 50_000)],
      counts: true,
      isActive: true,
      sortOrder: 5,
    }
    const created = (await post(venue.owner, '/admin/visit-card/services', input).expect(201))
      .body as VisitService
    await mark(venue, created.id)
    const update = (token: string) =>
      http()
        .put(`/v1/admin/visit-card/services/${created.id}`)
        .set(...bearer(token))
        .send({ ...input, name: text('Aroma'), isActive: false })
    await update(venue.owner).expect(200)
    const stranger = await openVenue()
    expect((await update(stranger.owner)).status).toBe(404)

    expect((await state(venue)).marks[0]?.item.name.en).toBe('Aroma Oil')
    expect((await markRaw(venue, created.id)).status).toBe(404)
    const twice = { ...input, options: [option(60, 1), option(60, 2)] }
    expect((await post(venue.owner, '/admin/visit-card/services', twice)).status).toBe(400)
  })

  it('владелец видит, кто копит, кто отметил и что выдано', async () => {
    const venue = await openVenue({ needed: 2 })
    const { guest } = await marks(venue, venue.thai, venue.thai, venue.oil)
    await post(venue.master, `/pos/visit-card/gifts/${firstGift(guest).id}/redeem`).expect(200)
    const activity = (
      await http()
        .get('/v1/admin/visit-card/activity')
        .set(...bearer(venue.manager))
        .expect(200)
    ).body as VisitActivity
    expect(activity).toMatchObject({
      marks30: 3,
      giftsWaiting: 0,
      giftsGiven: 1,
      guests: [{ guest: { name: 'Анна' }, done: 1, giftsWaiting: 0 }],
      gifts: [{ state: 'REDEEMED', staff: 'CASHIER' }],
    })
    expect(activity.marks).toHaveLength(3)
    expect(activity.marks[0]).toMatchObject({ staff: 'CASHIER', canVoid: true })
  })
})

describe('сообщение гостю', () => {
  // Отметки соседних тестов в этой же базе ждут отправки — нам нужны только свои.
  beforeEach(async () => {
    await owner.guestPointsNotice.updateMany({
      where: { doneAt: null },
      data: { doneAt: new Date(), outcome: 'STALE' },
    })
  })

  const deliver = async (): Promise<string[]> => {
    await notices.tick(NOON())
    return telegram.mock.calls.map(([, message]) => message)
  }

  it('после отметки — счёт, после девятой — подарок, каждое один раз', async () => {
    const venue = await openVenue({ needed: 2 })
    await mark(venue, venue.thai)
    const [first] = await deliver()
    expect(first).toContain('Традиционный тайский массаж, 60 мин')
    expect(first).toContain('На карточке 1 из 2, до подарка ещё 1.')
    expect(first).not.toContain('балл')

    await mark(venue, venue.thai)
    const all = await deliver()
    expect(all).toHaveLength(2)
    expect(all[1]).toContain('Вам подарок: Традиционный тайский массаж, 60 мин')
    expect(await deliver()).toHaveLength(2)
  })

  it('отметку отменили до отправки — молчим', async () => {
    const venue = await openVenue()
    const { guest } = await mark(venue, venue.thai)
    await post(venue.master, `/pos/visit-card/marks/${guest.marks[0]?.id ?? ''}/void`).expect(200)
    expect(await deliver()).toHaveLength(0)
  })
})
