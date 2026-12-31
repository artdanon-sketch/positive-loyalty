import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { hashSecret } from '../../src/common/crypto/hash-secret'
import { signGuestToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'
import { newSiteKey } from '../../src/integrations/site-key'

import { createMembershipFixture, type MembershipFixture } from './ledger-test-context'

/**
 * Привязка заказа на сайте к карте по QR и кнопке (31.12.2026). docs/02, раздел 5.6.17.
 *
 * Сайт заводит заявку ключом → гость по коду видит только заведения и знак → «Подключить» вошедшим гостем →
 * сайт опрашивает своим секретом и получает карту. Одно подтверждение, срок 5 минут, чужой ключ и чужой
 * секрет — один 401, гость без карты в заведении оформляется.
 */

const SECRET = 'site-link-secret-not-used-anywhere-else'
const GUEST_URL = 'https://guest.link.test'
const ORDER_URL = 'https://kefir.example/menu'

let app: INestApplication
let prisma: PrismaService
let guest: MembershipFixture
let second: MembershipFixture
let other: MembershipFixture
let guestToken: string
let siteKey: string
let otherSiteKey: string
let previousGuestUrl: string | undefined

const server = (): Server => app.getHttpServer() as Server

const addSiteKey = async (tenantIds: string[]): Promise<string> => {
  const key = newSiteKey()
  await prisma.siteKey.create({
    data: { name: `site-${randomUUID()}`, keyHash: hashSecret(key), tenantIds },
  })
  return key
}

interface Created {
  code: string
  pollToken: string
  mark: string
  expiresAt: string
  url: string
  venue: { id: string; name: string }
}

const create = (body: object = { device: 'pc' }, key: string | null = siteKey): request.Test => {
  const call = request(server()).post('/v1/integrations/site/link')
  return (key === null ? call : call.set('Authorization', `Bearer ${key}`)).send(body)
}
const created = async (body: object = { device: 'pc' }): Promise<Created> =>
  (await create(body).expect(200)).body as Created

const poll = (pollToken: string, key: string = siteKey): request.Test =>
  request(server())
    .post('/v1/integrations/site/link/poll')
    .set('Authorization', `Bearer ${key}`)
    .send({ pollToken })

const confirm = (code: string, token: string | null = guestToken): request.Test => {
  const call = request(server()).post('/v1/guest/site-link/confirm')
  return (token === null ? call : call.set('Authorization', `Bearer ${token}`)).send({ code })
}

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  previousGuestUrl = process.env['GUEST_APP_URL']
  process.env['GUEST_APP_URL'] = GUEST_URL

  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()
  prisma = moduleRef.get(PrismaService)

  guest = await createMembershipFixture(prisma)
  second = await createMembershipFixture(prisma)
  other = await createMembershipFixture(prisma)
  await prisma.guest.update({ where: { id: guest.guestId }, data: { displayName: 'Анна Котова' } })
  await prisma.tenant.update({
    where: { id: guest.tenantId },
    data: { brandName: 'Kefir', settings: { ordering: { mode: 'EXTERNAL_LINK', url: ORDER_URL } } },
  })
  await prisma.tenant.update({
    where: { id: second.tenantId },
    data: {
      brandName: 'ThaiNuki',
      settings: { ordering: { mode: 'EXTERNAL_LINK', url: 'https://thainuki.example/' } },
    },
  })

  guestToken = signGuestToken({ guestId: guest.guestId }, SECRET)
  // Ключ сайта на два заведения — как thainuki.asia: Kefir и ThaiNuki.
  siteKey = await addSiteKey([guest.tenantId, second.tenantId])
  otherSiteKey = await addSiteKey([other.tenantId])
}, 60_000)

afterAll(async () => {
  if (previousGuestUrl === undefined) delete process.env['GUEST_APP_URL']
  else process.env['GUEST_APP_URL'] = previousGuestUrl
  await app.close()
})

describe('Заявка сайта', () => {
  it('код для QR, секрет опроса, знак, срок 5 минут; в базе — только хеши', async () => {
    const link = await created({ device: 'pc', venue: 'kefir' })

    expect(link.code).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(link.pollToken).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(link.mark).toMatch(/^[A-Z][2-9]$/)
    expect(link.url).toBe(`${GUEST_URL}/l/${link.code}`)
    expect(link.venue).toEqual({ id: guest.tenantId, name: 'Kefir' })
    const ttl = new Date(link.expiresAt).getTime() - Date.now()
    expect(ttl).toBeGreaterThan(280_000)
    expect(ttl).toBeLessThanOrEqual(300_000)

    const rows = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM "SiteLink" WHERE "codeHash" = ${hashSecret(link.code)} AND "pollHash" = ${hashSecret(link.pollToken)}
    `
    expect(Number(rows[0]?.n)).toBe(1)
    const plain = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM "SiteLink" WHERE "codeHash" = ${link.code} OR "pollHash" = ${link.pollToken}
    `
    expect(Number(plain[0]?.n)).toBe(0)
  })

  it('кухня заказа выбирает заведение ключа: thainuki → ThaiNuki', async () => {
    const link = await created({ device: 'phone', venue: 'thainuki' })
    expect(link.venue.name).toBe('ThaiNuki')
  })

  it('без ключа и с мусорным ключом — 401; тело не той формы — 400', async () => {
    await create({ device: 'pc' }, null).expect(401)
    await create({ device: 'pc' }, newSiteKey()).expect(401)
    await create({ device: 'tv' }).expect(400)
    await create({ device: 'pc', extra: 1 }).expect(400)
  })
})

describe('Опрос и подтверждение', () => {
  it('ждём → «Подключить» → сайт получает участие, имя не целиком и баланс', async () => {
    const link = await created({ device: 'pc', venue: 'kefir' })
    const waiting = await poll(link.pollToken).expect(200)
    expect(waiting.body).toMatchObject({
      status: 'WAITING',
      membershipId: null,
      name: null,
      points: null,
    })

    const done = await confirm(link.code).expect(200)
    expect(done.body).toMatchObject({
      status: 'CONFIRMED',
      device: 'pc',
      venue: { id: guest.tenantId, name: 'Kefir' },
      returnUrl: ORDER_URL,
    })

    const after = await poll(link.pollToken).expect(200)
    expect(after.body).toMatchObject({
      status: 'CONFIRMED',
      membershipId: guest.membershipId,
      name: 'Ан•• К.',
      venue: { id: guest.tenantId, name: 'Kefir' },
    })
    expect(typeof (after.body as { points: unknown }).points).toBe('number')

    const audit = await prisma.auditLog.count({
      where: {
        tenantId: guest.tenantId,
        action: 'SITE_LINK_CONFIRMED',
        entityId: guest.membershipId,
      },
    })
    expect(audit).toBeGreaterThanOrEqual(1)
  })

  it('ВОЗВРАТ НА СВОЙ САЙТ: адрес сайта заказа принимается, только если он — адрес заказа заведения ключа', async () => {
    // Корзина на thainuki.example, а больше еды Кефира — заявка на Kefir, но вернуть надо на thainuki.example.
    const own = await created({
      device: 'phone',
      venue: 'kefir',
      returnTo: 'https://thainuki.example/',
    })
    expect((await confirm(own.code).expect(200)).body).toMatchObject({
      returnUrl: 'https://thainuki.example/',
    })

    // Чужой адрес — не перенаправляем туда, а возвращаем на адрес заведения заявки.
    const evil = await created({
      device: 'phone',
      venue: 'kefir',
      returnTo: 'https://evil.example/',
    })
    expect((await confirm(evil.code).expect(200)).body).toMatchObject({ returnUrl: ORDER_URL })
  })

  it('КОРЗИНА ПОМЕНЯЕТСЯ: после «Подключить» гость — участник обеих кухонь, касса второй найдёт его по карте', async () => {
    const newcomer = await createMembershipFixture(prisma)
    const link = await created({ device: 'phone', venue: 'kefir' })
    await confirm(link.code, signGuestToken({ guestId: newcomer.guestId }, SECRET)).expect(200)
    const card = (await poll(link.pollToken).expect(200)).body as { membershipId: string }

    const both = await prisma.membership.findMany({
      where: { guestId: newcomer.guestId, tenantId: { in: [guest.tenantId, second.tenantId] } },
    })
    expect(both.map((m) => m.tenantId).sort()).toEqual([guest.tenantId, second.tenantId].sort())

    // Касса ThaiNuki получает карту Kefir (заказ стал только тайским) — membership_here находит гостя здесь.
    const here = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${second.tenantId}, true)`
      return tx.$queryRaw<
        { membershipId: string }[]
      >`SELECT "membershipId" FROM membership_here(${card.membershipId}::text)`
    })
    expect(here[0]?.membershipId).toBe(both.find((m) => m.tenantId === second.tenantId)?.id)
  })

  it('ПОВТОР и ДВЕ ВКЛАДКИ: второе «Подключить» — 409, карта остаётся первой', async () => {
    const link = await created()
    const intruder = await createMembershipFixture(prisma)
    const intruderToken = signGuestToken({ guestId: intruder.guestId }, SECRET)

    const [a, b] = await Promise.all([confirm(link.code), confirm(link.code, intruderToken)])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    await confirm(link.code).expect(409)

    const after = await poll(link.pollToken).expect(200)
    const winner = a.status === 200 ? guest.guestId : intruder.guestId
    const row = await prisma.membership.findUniqueOrThrow({
      where: { id: (after.body as { membershipId: string }).membershipId },
    })
    expect(row.guestId).toBe(winner)
  })

  it('гость без карты в заведении заявки — участие оформляется', async () => {
    const newcomer = await createMembershipFixture(prisma)
    const link = await created({ device: 'phone', venue: 'thainuki' })
    await confirm(link.code, signGuestToken({ guestId: newcomer.guestId }, SECRET)).expect(200)

    const made = await prisma.membership.findFirst({
      where: { guestId: newcomer.guestId, tenantId: second.tenantId },
    })
    expect(made).not.toBeNull()
    const after = await poll(link.pollToken).expect(200)
    expect((after.body as { membershipId: string }).membershipId).toBe(made?.id)
  })

  it('срок вышел, пока гость входил — 410; сайт видит EXPIRED', async () => {
    const link = await created()
    await prisma.$executeRaw`UPDATE "SiteLink" SET "expiresAt" = now() AT TIME ZONE 'UTC' - interval '1 second' WHERE "codeHash" = ${hashSecret(link.code)}`
    const res = await confirm(link.code).expect(410)
    expect((res.body as { error: { code: string } }).error.code).toBe('LINK_EXPIRED')
    expect((await poll(link.pollToken).expect(200)).body).toMatchObject({
      status: 'EXPIRED',
      membershipId: null,
    })
  })

  it('«Это не я» гасит заявку: подтверждение после — 410, сайт видит DECLINED', async () => {
    const link = await created()
    await request(server())
      .post('/v1/guest/site-link/decline')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ code: link.code })
      .expect(200, { status: 'DECLINED' })
    await confirm(link.code).expect(410)
    expect((await poll(link.pollToken).expect(200)).body).toMatchObject({ status: 'DECLINED' })
  })

  it('без входа «Подключить» — 401; несуществующий код — 404; не той формы — 400', async () => {
    const link = await created()
    await confirm(link.code, null).expect(401)
    await confirm('A'.repeat(22)).expect(404)
    await confirm('short').expect(400)
  })
})

describe('Чужие', () => {
  it('ЧУЖОЙ КЛЮЧ: опрос чужим ключом или чужим секретом — один 401', async () => {
    const link = await created()
    await poll(link.pollToken, otherSiteKey).expect(401)
    await poll('x'.repeat(43)).expect(401)
    await confirm(link.code).expect(200)
    // Даже после подтверждения чужой ключ карту не видит.
    await poll(link.pollToken, otherSiteKey).expect(401)
  })

  it('ЧУЖОЙ ОТСКАНИРОВАВШИЙ: без входа видит только заведения, знак и срок', async () => {
    const link = await created({ device: 'pc', venue: 'kefir' })
    const peek = await request(server()).get(`/v1/guest/site-link/${link.code}`).expect(200)
    expect(peek.body).toEqual({
      status: 'WAITING',
      expiresAt: link.expiresAt,
      mark: link.mark,
      device: 'pc',
      venue: { id: guest.tenantId, name: 'Kefir' },
      venues: ['Kefir', 'ThaiNuki'],
    })
    await request(server()).get('/v1/guest/site-link/bad').expect(400)
    await request(server())
      .get(`/v1/guest/site-link/${'B'.repeat(22)}`)
      .expect(404)
  })

  it('отозванный ключ: заявка и опрос — 401', async () => {
    const key = await addSiteKey([other.tenantId])
    const link = (await create({ device: 'pc' }, key).expect(200)).body as Created
    await prisma.siteKey.updateMany({
      where: { keyHash: hashSecret(key) },
      data: { revokedAt: new Date() },
    })
    await create({ device: 'pc' }, key).expect(401)
    await poll(link.pollToken, key).expect(401)
  })
})
