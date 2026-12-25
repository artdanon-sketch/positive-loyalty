import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { NetworkGuestCard, NetworkGuestsList, Overview } from '@positive/contracts'
import { NetworkGuestCard as CardSchema, Overview as OverviewSchema } from '@positive/contracts'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { hashPin } from '../../src/auth/pin'
import { POS_TICKET_AUDIENCE, POS_TICKET_ISSUER, posTicketKey } from '../../src/auth/pos-ticket'
import { resetEnvCache } from '../../src/common/config/env'
import { signAccessToken } from '../../src/common/tenant/access-token'
import { LedgerService } from '../../src/core/ledger.service'
import { PrismaService } from '../../src/core/prisma.service'

import { createTenant, idempotencyKey, POS_ORIGIN } from './ledger-test-context'

/**
 * Сеть владельца целиком: первый экран, гости и вход по коду из POSik (26.12.2026).
 *
 * Главное — граница: видны ровно подтверждённые заведения этого человека, право
 * спрашивается на каждый запрос, а гость двух заведений считается один раз.
 */

const SECRET = 'owner-network-access-secret-not-used-anywhere-else'
const TICKET_SECRET = 'owner-network-ticket-secret-not-used-anywhere-else'
const PASSWORD = 'пароль-владельца'
const PHONE_UA = 'Mozilla/5.0 (Linux; Android 14; SM-S911B Build/UP1A; wv) Chrome/120 Mobile'

interface Venue {
  tenantId: string
  ownerId: string
  managerId: string
  cashierId: string
  merchantId: string
  linkSecret: string
}

let app: INestApplication
let prisma: PrismaService
let ledger: LedgerService
let kefir: Venue
let sushi: Venue
let stranger: Venue
let person: string
/** Каждый запуск — свой адрес: счётчик промахов общий на процесс. */
let ip: string

const server = (): Server => app.getHttpServer() as Server

const makeVenue = async (): Promise<Venue> => {
  const tenantId = await createTenant(prisma)
  const merchantId = `pos-${randomUUID().slice(0, 12)}`
  const linkSecret = `link-${randomUUID()}`
  await prisma.posLink.create({
    data: { tenantId, posMerchantId: merchantId, webhookSecret: linkSecret },
  })
  const staff = async (role: 'OWNER' | 'MANAGER' | 'CASHIER'): Promise<string> =>
    (await prisma.staff.create({ data: { tenantId, role, displayName: role } })).id
  return {
    tenantId,
    merchantId,
    linkSecret,
    ownerId: await staff('OWNER'),
    managerId: await staff('MANAGER'),
    cashierId: await staff('CASHIER'),
  }
}

const ticket = (venue: Venue): string =>
  jwt.sign(
    { sub: person, mid: venue.merchantId, vid: 'pos-venue', own: true },
    posTicketKey(TICKET_SECRET, venue.linkSecret),
    {
      algorithm: 'HS256',
      issuer: POS_TICKET_ISSUER,
      audience: POS_TICKET_AUDIENCE,
      expiresIn: 60,
      jwtid: randomUUID(),
    },
  )

const signIn = async (main: Venue, ...others: Venue[]): Promise<string> => {
  const response = await request(server())
    .post('/v1/auth/staff/pos-ticket')
    .send({ ticket: ticket(main), others: others.map(ticket) })
    .expect(200)
  return (response.body as { accessToken: string }).accessToken
}

const get = (token: string, path: string) =>
  request(server()).get(`/v1${path}`).set('Authorization', `Bearer ${token}`)

const post = (token: string, path: string, body: object = {}) =>
  request(server()).post(`/v1${path}`).set('Authorization', `Bearer ${token}`).send(body)

const fromPhone = (path: string, body: object) =>
  request(server())
    .post(`/v1/auth/owner-app/${path}`)
    .set('User-Agent', PHONE_UA)
    .set('X-Forwarded-For', ip)
    .send(body)

const makeGuest = async (displayName: string): Promise<string> =>
  (
    await prisma.guest.create({
      data: { phoneE164: `+66${String(Date.now()).slice(-6)}${randomDigits()}`, displayName },
    })
  ).id

const randomDigits = (): string => String(Math.floor(Math.random() * 1_000)).padStart(3, '0')

const join = async (guestId: string, venue: Venue, firstVisitAt?: Date): Promise<string> =>
  (
    await prisma.membership.create({
      data: {
        guestId,
        tenantId: venue.tenantId,
        ...(firstVisitAt === undefined ? {} : { firstVisitAt, lastVisitAt: firstVisitAt }),
      },
    })
  ).id

const buy = (membershipId: string, venue: Venue, basisAmount: number, amount: number) =>
  ledger.earn(
    {
      membershipId,
      amount,
      basisAmount,
      idempotencyKey: idempotencyKey('net'),
      refType: 'receipt',
      refId: randomUUID(),
      ...POS_ORIGIN,
    },
    { tenantId: venue.tenantId },
  )

const PATHS = ['/admin/network/overview', '/admin/network/guests']

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  process.env['POS_LOYALTY_TICKET_SECRET'] = TICKET_SECRET
  resetEnvCache()
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  ;(app.getHttpAdapter().getInstance() as { set: (k: string, v: number) => void }).set(
    'trust proxy',
    1,
  )
  await app.init()
  prisma = moduleRef.get(PrismaService)
  ledger = moduleRef.get(LedgerService)
}, 60_000)

afterAll(async () => {
  delete process.env['POS_LOYALTY_TICKET_SECRET']
  resetEnvCache()
  await app.close()
})

beforeEach(async () => {
  person = `pos-user-${randomUUID()}`
  ip = `10.${randomUUID()
    .replace(/\D/g, '')
    .padEnd(6, '1')
    .slice(0, 6)
    .replace(/(..)(..)(..)/, (_, a, b, c) => `${Number(a)}.${Number(b)}.${Number(c)}`)}`
  ;[kefir, sushi, stranger] = await Promise.all([makeVenue(), makeVenue(), makeVenue()])
})

describe('Первый экран: сеть и одно заведение', () => {
  it('гость двух заведений — один раз; «впервые» — впервые во всю сеть; чужое не видно', async () => {
    const anna = await makeGuest('Анна')
    const oleg = await makeGuest('Олег')
    const outsider = await makeGuest('Чужой')
    const annaKefir = await join(anna, kefir, new Date(Date.now() - 40 * 86_400_000))
    await buy(annaKefir, kefir, 100_000, 5_000)
    await buy(await join(anna, sushi), sushi, 50_000, 2_500)
    await buy(await join(oleg, sushi), sushi, 20_000, 1_000)
    await buy(await join(outsider, stranger), stranger, 990_000, 49_500)

    const token = await signIn(kefir, sushi)
    const response = await get(token, '/admin/network/overview?period=today').expect(200)
    const body = OverviewSchema.parse(response.body)

    expect(body.totals).toMatchObject({
      guests: 2,
      newGuests: 1,
      returned: 1,
      purchases: 170_000,
      receipts: 3,
      pointsEarned: 8_500,
    })
    expect(body.pointsHeld).toBe(8_500)
    expect(body.totalGuests).toBe(2)
    expect(body.days).toHaveLength(7)
    expect(body.days.at(-1)).toMatchObject({ new: 1, returning: 1 })
    expect(body.venues.map((venue) => venue.tenantId).sort()).toEqual(
      [kefir.tenantId, sushi.tenantId].sort(),
    )
    expect(JSON.stringify(body)).not.toContain(stranger.tenantId)
    expect(body.events.some((event) => event.guestName === 'Чужой')).toBe(false)
    expect(body.events.some((event) => event.kind === 'PURCHASE')).toBe(true)

    // То же заведение отдельно: Анна там впервые, и это уже про него одного.
    const one = await get(token, '/admin/overview?period=7d').expect(200)
    expect((one.body as Overview).totals).toMatchObject({ guests: 1, purchases: 100_000 })
  })

  it('отменённый чек не считается; пустое заведение — нули, а не ошибка', async () => {
    const token = await signIn(kefir)
    const empty = OverviewSchema.parse((await get(token, '/admin/overview').expect(200)).body)
    expect(empty).toMatchObject({ pointsHeld: 0, totalGuests: 0, events: [] })
    expect(empty.totals.guests).toBe(0)

    const { entry } = await buy(await join(await makeGuest('Анна'), kefir), kefir, 100_000, 5_000)
    await ledger.reverse(
      {
        entryId: entry.id,
        idempotencyKey: idempotencyKey('net-void'),
        reason: 'STAFF_ERROR',
        ...POS_ORIGIN,
      },
      { tenantId: kefir.tenantId },
    )
    const after = await get(token, '/admin/network/overview').expect(200)
    expect((after.body as Overview).totals).toMatchObject({ guests: 0, purchases: 0 })
  })

  it('общие баллы не удваиваются ни в сумме, ни у гостя, ни в карточке', async () => {
    await prisma.tenant.updateMany({
      where: { id: { in: [kefir.tenantId, sushi.tenantId] } },
      data: { pointsNetworkId: randomUUID() },
    })
    const anna = await makeGuest('Анна')
    await buy(await join(anna, kefir), kefir, 100_000, 5_000)
    await buy(await join(anna, sushi), sushi, 40_000, 2_000)

    const token = await signIn(kefir, sushi)
    const all = (await get(token, '/admin/network/overview').expect(200)).body as Overview
    expect(all.pointsHeld).toBe(7_000)
    // Одно заведение: у его гостя на руках весь общий баланс.
    const one = (await get(token, '/admin/overview').expect(200)).body as Overview
    expect(one.pointsHeld).toBe(7_000)

    const list = (await get(token, '/admin/network/guests').expect(200)).body as NetworkGuestsList
    expect(list.items[0]?.points).toBe(7_000)
    const card = (await get(token, `/admin/network/guests/${anna}`).expect(200))
      .body as NetworkGuestCard
    expect(card.wallets).toHaveLength(1)
    expect(card.wallets[0]?.points).toBe(7_000)
  })
})

describe('Слитые карты и записи задним числом', () => {
  it('две карты одного человека — один гость на обзоре и в списке', async () => {
    const main = await makeGuest('Анна')
    const old = await makeGuest('Анна, вторая карта')
    const mainKefir = await join(main, kefir)
    await buy(mainKefir, kefir, 100_000, 5_000)
    const shell = await join(old, kefir)
    await buy(shell, kefir, 30_000, 1_500)
    const moved = await join(old, sushi)
    await buy(moved, sushi, 50_000, 2_500)
    // Как card-merge.service.ts: участие переезжает или вливается, журнал остаётся прежним.
    await prisma.membership.update({ where: { id: moved }, data: { guestId: main } })
    await prisma.membership.update({ where: { id: shell }, data: { mergedIntoId: mainKefir } })

    const token = await signIn(kefir, sushi)
    const all = (await get(token, '/admin/network/overview').expect(200)).body as Overview
    expect(all.totals).toMatchObject({ guests: 1, receipts: 3, purchases: 180_000 })
    expect(all.totalGuests).toBe(1)
    expect(new Set(all.events.map((event) => event.guestId))).toEqual(new Set([main]))
    expect(new Set(all.events.map((event) => event.guestName))).toEqual(new Set(['Анна']))
    const one = (await get(token, '/admin/overview').expect(200)).body as Overview
    expect(one).toMatchObject({ totalGuests: 1, totals: { guests: 1, receipts: 2 } })

    const list = (await get(token, '/admin/network/guests').expect(200)).body as NetworkGuestsList
    expect(list.items.map((row) => row.guestId)).toEqual([main])
    expect(list.venues.map((venue) => venue.guests)).toEqual([1, 1])
    await get(token, `/admin/network/guests/${old}`).expect(404)
  })

  it('перенос старых баллов не вытесняет сегодняшний чек из ленты', async () => {
    const anna = await join(await makeGuest('Анна'), kefir)
    await buy(anna, kefir, 100_000, 5_000)
    const guestId = (await prisma.membership.findUniqueOrThrow({ where: { id: anna } })).guestId
    await prisma.ledgerEntry.createMany({
      data: Array.from({ length: 14 }, (_, index) => ({
        tenantId: kefir.tenantId,
        guestId,
        membershipId: anna,
        type: 'ADJUST' as const,
        amount: 0,
        balanceAfter: 5_000,
        currency: 'THB',
        idempotencyKey: idempotencyKey('net-old'),
        occurredAt: new Date(Date.now() - (20 + index) * 86_400_000),
        ...POS_ORIGIN,
      })),
    })

    const token = await signIn(kefir)
    const { events } = (await get(token, '/admin/overview').expect(200)).body as Overview
    expect(events.some((event) => event.kind === 'PURCHASE')).toBe(true)
  })

  it('соседа по общим баллам владелец не видит — баллы на руках всё равно верные', async () => {
    await prisma.tenant.updateMany({
      where: { id: { in: [kefir.tenantId, stranger.tenantId] } },
      data: { pointsNetworkId: randomUUID() },
    })
    const anna = await makeGuest('Анна')
    await buy(await join(anna, kefir), kefir, 100_000, 5_000)
    await buy(await join(anna, stranger), stranger, 40_000, 2_000)
    await buy(await join(await makeGuest('Олег'), sushi), sushi, 20_000, 1_000)

    const token = await signIn(kefir, sushi)
    const all = (await get(token, '/admin/network/overview').expect(200)).body as Overview
    expect(all.pointsHeld).toBe(8_000)
  })
})

describe('Гости сети', () => {
  it('один список, счётчики, фильтр, поиск; чужого заведения в фильтре нет', async () => {
    const anna = await makeGuest('Анна Сетевая')
    await buy(await join(anna, kefir), kefir, 100_000, 5_000)
    await buy(await join(anna, sushi), sushi, 50_000, 2_500)
    await join(await makeGuest('Олег'), sushi)
    await join(await makeGuest('Чужой'), stranger)
    const token = await signIn(kefir, sushi)

    const all = (await get(token, '/admin/network/guests').expect(200)).body as NetworkGuestsList
    expect(all.items.map((row) => row.displayName)).toEqual(['Анна Сетевая', 'Олег'])
    expect(all).toMatchObject({ total: 2, all: 2 })
    expect(all.items[0]?.venues).toHaveLength(2)
    expect(all.items[0]?.points).toBe(7_500)

    const one = await get(token, `/admin/network/guests?venue=${kefir.tenantId}`).expect(200)
    expect(one.body).toMatchObject({ total: 1, all: 2 })
    const found = await get(token, `/admin/network/guests?q=${encodeURIComponent('олег')}`)
    expect((found.body as NetworkGuestsList).total).toBe(1)

    await get(token, `/admin/network/guests?venue=${stranger.tenantId}`).expect(404)
    await get(token, '/admin/network/guests?limit=0').expect(400)
  })

  it('карточка: где и сколько; состав — у заказа с сайта; гость только соседа — 404', async () => {
    const anna = await makeGuest('Анна')
    await buy(await join(anna, kefir), kefir, 100_000, 5_000)
    await buy(await join(anna, sushi), sushi, 50_000, 2_500)
    await join(anna, stranger)
    await prisma.guestOrder.create({
      data: {
        tenantId: kefir.tenantId,
        guestId: anna,
        siteKeyId: randomUUID(),
        number: 512,
        status: 'DONE',
        total: 89_000,
        items: [{ name: 'Борщ', qty: 2 }, { чужое: 'поле' }],
        placedAt: new Date(),
        asOf: new Date(),
      },
    })
    const token = await signIn(kefir, sushi)

    const response = await get(token, `/admin/network/guests/${anna}?locale=ru`).expect(200)
    const card = CardSchema.parse(response.body)
    // Сумма — только чеки: заказ с сайта в неё не входит.
    expect(card).toMatchObject({ visitsTotal: 2, spentTotal: 150_000, averageCheck: 75_000 })
    expect(card.wallets).toHaveLength(2)
    expect(card.timeline.find((item) => item.kind === 'ORDER')).toMatchObject({
      orderNumber: 512,
      items: [{ name: 'Борщ', qty: 2 }],
    })
    expect(JSON.stringify(card)).not.toContain(stranger.tenantId)

    const outsider = await makeGuest('Чужой')
    await join(outsider, stranger)
    await get(token, `/admin/network/guests/${outsider}`).expect(404)

    // Карточка одного заведения отдаёт заказы только тем, кто попросил.
    const plain = await get(token, `/admin/guests/${anna}`).expect(200)
    expect(plain.body).not.toHaveProperty('orders')
    const asked = await get(token, `/admin/guests/${anna}?orders=1`).expect(200)
    expect((asked.body as { orders: unknown[] }).orders).toHaveLength(1)
  })
})

describe('Кому сеть закрыта', () => {
  it('пароль, менеджер, кассир, чужой человек', async () => {
    await signIn(kefir, sushi)
    const email = `${randomUUID()}@owner.example`
    await prisma.staff.update({
      where: { id: kefir.ownerId },
      data: { email, passwordHash: await hashPin(PASSWORD) },
    })
    const login = await request(server())
      .post('/v1/auth/staff/login')
      .send({ email, password: PASSWORD })
      .expect(200)
    const byPassword = (login.body as { accessToken: string }).accessToken
    const token = (actorId: string, role: 'MANAGER' | 'CASHIER'): string =>
      signAccessToken({ tenantId: kefir.tenantId, actorId, role }, SECRET)

    for (const path of [...PATHS, `/admin/network/guests/${randomUUID()}`]) {
      const refused = await get(byPassword, path).expect(403)
      expect((refused.body as { error: { code: string } }).error.code).toBe(
        'OWNER_NETWORK_REQUIRED',
      )
      await get(token(kefir.managerId, 'MANAGER'), path).expect(403)
      await get(token(kefir.cashierId, 'CASHIER'), path).expect(403)
      await request(server()).get(`/v1${path}`).expect(401)
    }
    await get(token(kefir.managerId, 'MANAGER'), '/admin/overview').expect(200)
    await get(token(kefir.cashierId, 'CASHIER'), '/admin/overview').expect(403)
    await post(byPassword, '/auth/staff/owner-codes').expect(403)
    expect((await get(byPassword, '/auth/staff/venues/access').expect(200)).body).toEqual({
      until: null,
    })
  })

  it('отозвали доступ к заведению — его цифр и гостей нет уже в следующем запросе', async () => {
    const oleg = await makeGuest('Олег')
    await buy(await join(oleg, sushi), sushi, 20_000, 1_000)
    const token = await signIn(kefir, sushi)
    await get(token, `/admin/network/guests/${oleg}`).expect(200)

    await prisma.posOwnerAccess.updateMany({
      where: { tenantId: sushi.tenantId },
      data: { revokedAt: new Date() },
    })
    const body = (await get(token, '/admin/network/overview').expect(200)).body as Overview
    expect(body.venues.map((venue) => venue.tenantId)).toEqual([kefir.tenantId])
    expect(body.totals.guests).toBe(0)
    await get(token, `/admin/network/guests/${oleg}`).expect(404)

    await prisma.posOwnerAccess.updateMany({
      where: { tenantId: kefir.tenantId },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    })
    for (const path of PATHS) await get(token, path).expect(401)
  })
})

describe('Приложение «Владелец» по коду из POSik', () => {
  interface Created {
    id: string
    code: string
  }
  const newCode = async (token: string): Promise<Created> =>
    (await post(token, '/auth/staff/owner-codes').expect(201)).body as Created
  const claim = async (code: string): Promise<string> =>
    ((await fromPhone('claim', { code }).expect(200)).body as { claimToken: string }).claimToken

  it('код с пробелом → владелец видит телефон → подтвердил → вся сеть; второй раз — нет', async () => {
    const token = await signIn(kefir, sushi)
    const { id, code } = await newCode(token)
    const claimToken = await claim(`${code.slice(0, 4)} ${code.slice(4)}`)

    expect((await get(token, `/auth/staff/owner-codes/${id}`).expect(200)).body).toEqual({
      status: 'ENTERED',
      device: 'Android, SM-S911B',
    })
    expect((await fromPhone('redeem', { claimToken }).expect(200)).body).toEqual({ tokens: null })

    await post(token, `/auth/staff/owner-codes/${id}/decision`, { allow: true }).expect(200)
    const redeemed = await fromPhone('redeem', { claimToken }).expect(200)
    const phone = (redeemed.body as { tokens: { accessToken: string } }).tokens.accessToken
    const venues = (await get(phone, '/admin/network/overview').expect(200)).body as Overview
    expect(venues.venues).toHaveLength(2)
    expect((await get(phone, '/auth/staff/venues/access').expect(200)).body).not.toEqual({
      until: null,
    })

    await fromPhone('redeem', { claimToken }).expect(400)
    await fromPhone('claim', { code }).expect(400)
    const trail = await prisma.auditLog.findMany({
      where: { tenantId: kefir.tenantId, action: { startsWith: 'OWNER_APP_' } },
      select: { action: true },
    })
    expect(trail.map((row) => row.action).sort()).toEqual([
      'OWNER_APP_ALLOWED',
      'OWNER_APP_CONNECTED',
    ])
  })

  it('«Не мой» и чужой владелец телефон не пускают', async () => {
    const token = await signIn(kefir, sushi)
    const { id, code } = await newCode(token)
    const claimToken = await claim(code)

    person = `pos-user-${randomUUID()}`
    const outsider = await signIn(stranger)
    await post(outsider, `/auth/staff/owner-codes/${id}/decision`, { allow: true }).expect(400)
    expect((await fromPhone('redeem', { claimToken }).expect(200)).body).toEqual({ tokens: null })

    await post(token, `/auth/staff/owner-codes/${id}/decision`, { allow: false }).expect(200)
    await fromPhone('redeem', { claimToken }).expect(400)
  })

  it('доступ отозвали между подтверждением и входом — входа нет', async () => {
    const token = await signIn(kefir)
    const { id, code } = await newCode(token)
    const claimToken = await claim(code)
    await post(token, `/auth/staff/owner-codes/${id}/decision`, { allow: true }).expect(200)
    await prisma.posOwnerAccess.updateMany({
      where: { tenantId: kefir.tenantId },
      data: { revokedAt: new Date() },
    })
    await fromPhone('redeem', { claimToken }).expect(403)
  })

  it('перебор: десять промахов — и адрес ждёт, даже с верным кодом', async () => {
    const { code } = await newCode(await signIn(kefir))
    const wrong = code === '00000000' ? '00000001' : '00000000'
    for (let i = 0; i < 10; i++) await fromPhone('claim', { code: wrong }).expect(400)
    await fromPhone('claim', { code }).expect(429)
    await fromPhone('claim', { code: '123' }).expect(400)
  })
})
