import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { hashPin } from '../../src/auth/pin'
import { POS_TICKET_AUDIENCE, POS_TICKET_ISSUER, posTicketKey } from '../../src/auth/pos-ticket'
import { resetEnvCache } from '../../src/common/config/env'
import { signAccessToken, verifyAccessToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'

import { createTenant } from './ledger-test-context'

/**
 * Один вход владельца сети на все его заведения (16.12.2026).
 *
 * Главное — граница: переключатель открывает ровно те заведения, где этот же
 * человек POSitive связан с владельцем подписанным билетом и жива связка кассы.
 */

const SECRET = 'owner-venues-access-secret-not-used-anywhere-else'
const TICKET_SECRET = 'owner-venues-ticket-secret-not-used-anywhere-else'

interface Venue {
  tenantId: string
  ownerId: string
  managerId: string
  merchantId: string
  linkSecret: string
}
interface Tokens {
  accessToken: string
  refreshToken: string
  subject: { staffId: string; tenantId: string; role: string }
}

let app: INestApplication
let prisma: PrismaService
let kefir: Venue
let sushi: Venue
let stranger: Venue
let person: string

const server = (): Server => app.getHttpServer() as Server

const makeVenue = async (): Promise<Venue> => {
  const tenantId = await createTenant(prisma)
  const merchantId = `pos-${randomUUID().slice(0, 12)}`
  const linkSecret = `link-${randomUUID()}`
  await prisma.posLink.create({
    data: { tenantId, posMerchantId: merchantId, webhookSecret: linkSecret },
  })
  const staff = (role: 'OWNER' | 'MANAGER') =>
    prisma.staff.create({
      data: { tenantId, role, displayName: role },
      select: { id: true },
    })
  return {
    tenantId,
    merchantId,
    linkSecret,
    ownerId: (await staff('OWNER')).id,
    managerId: (await staff('MANAGER')).id,
  }
}

const ticket = (venue: Venue, claims: Record<string, unknown> = {}, linkSecret?: string): string =>
  jwt.sign(
    { sub: person, mid: venue.merchantId, vid: 'pos-venue', own: true, ...claims },
    posTicketKey(TICKET_SECRET, linkSecret ?? venue.linkSecret),
    {
      algorithm: 'HS256',
      issuer: POS_TICKET_ISSUER,
      audience: POS_TICKET_AUDIENCE,
      expiresIn: 60,
      jwtid: randomUUID(),
    },
  )

const exchange = (main: string, others?: string[]) =>
  request(server()).post('/v1/auth/staff/pos-ticket').send({ ticket: main, others })

const signIn = async (main: string, others?: string[]): Promise<Tokens> =>
  (await exchange(main, others).expect(200)).body as Tokens

const venuesOf = async (token: string): Promise<string[]> => {
  const response = await request(server())
    .get('/v1/auth/staff/venues')
    .set('Authorization', `Bearer ${token}`)
    .expect(200)
  return (response.body as Array<{ tenantId: string }>).map((venue) => venue.tenantId).sort()
}

const switchTo = (token: string, tenantId: string) =>
  request(server())
    .post('/v1/auth/staff/venues/switch')
    .set('Authorization', `Bearer ${token}`)
    .send({ tenantId })

const accessOf = (venue: Venue) =>
  prisma.posOwnerAccess.findUnique({
    where: { tenantId_posUserId: { tenantId: venue.tenantId, posUserId: person } },
  })

const PASSWORD = 'пароль-владельца'

/** Владельцу — почта и пароль; возвращает почту. */
const givePassword = async (venue: Venue): Promise<string> => {
  const email = `${randomUUID()}@owner.example`
  await prisma.staff.update({
    where: { id: venue.ownerId },
    data: { email, passwordHash: await hashPin(PASSWORD) },
  })
  return email
}

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  process.env['POS_LOYALTY_TICKET_SECRET'] = TICKET_SECRET
  resetEnvCache()
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()
  prisma = moduleRef.get(PrismaService)
}, 60_000)

afterAll(async () => {
  delete process.env['POS_LOYALTY_TICKET_SECRET']
  resetEnvCache()
  await app.close()
})

beforeEach(async () => {
  person = `pos-user-${randomUUID()}`
  ;[kefir, sushi, stranger] = await Promise.all([makeVenue(), makeVenue(), makeVenue()])
})

describe('Владелец сети: вход из POSik без пароля', () => {
  it('первый же билет пускает строкой единственного владельца, никого не заводит', async () => {
    const tokens = await signIn(ticket(kefir))
    expect(tokens.subject).toMatchObject({ staffId: kefir.ownerId, role: 'OWNER' })
    expect((await accessOf(kefir))?.staffId).toBe(kefir.ownerId)
    expect(await prisma.staff.count({ where: { tenantId: kefir.tenantId } })).toBe(2)
  })

  it('второй владелец сети входит рядом с первым и не вытесняет его', async () => {
    const first = await signIn(ticket(kefir))
    const second = await signIn(ticket(kefir, { sub: randomUUID() }))
    expect(second.subject.staffId).toBe(kefir.ownerId)
    expect(await venuesOf(first.accessToken)).toEqual([kefir.tenantId])
  })

  it('самый первый вход, несколько раз одновременно: все проходят, доступ один', async () => {
    const answers = await Promise.all(Array.from({ length: 6 }, () => exchange(ticket(kefir))))
    expect(answers.map((answer) => answer.status)).toEqual(Array(6).fill(200))
    expect(await prisma.posOwnerAccess.count({ where: { tenantId: kefir.tenantId } })).toBe(1)
  })

  it('билет без признака владельца сети сам ничего не открывает', async () => {
    await exchange(ticket(kefir, { own: undefined })).expect(403)
    await exchange(ticket(kefir, { own: 'true' })).expect(403)
    expect(await accessOf(kefir)).toBeNull()
  })

  it('владельцев в заведении двое — сам не выбирает, просит пароль', async () => {
    await prisma.staff.create({
      data: { tenantId: kefir.tenantId, role: 'OWNER', displayName: 'Второй' },
    })
    await exchange(ticket(kefir)).expect(403)
  })

  it('«Отвязать» закрывает сразу: токен, refresh и новый билет; новому владельцу не мешает', async () => {
    const tokens = await signIn(ticket(kefir))
    const bearer = `Bearer ${tokens.accessToken}`
    await request(server())
      .delete(`/v1/admin/staff/${kefir.ownerId}/pos-link`)
      .set('Authorization', bearer)
      .expect(200)

    await request(server()).get('/v1/admin/staff').set('Authorization', bearer).expect(401)
    await request(server())
      .post('/v1/auth/refresh')
      .send({ refreshToken: tokens.refreshToken })
      .expect(401)
    const response = await exchange(ticket(kefir)).expect(403)
    expect((response.body as { error: { code: string } }).error.code).toBe(
      'POS_TICKET_LINK_REQUIRED',
    )
    await exchange(ticket(kefir, { sub: randomUUID() })).expect(200)
  })

  it('отозванный возвращается паролем — снова владельцем сети, с переключателем', async () => {
    await signIn(ticket(kefir), [ticket(sushi)])
    await prisma.posOwnerAccess.updateMany({
      where: { tenantId: kefir.tenantId },
      data: { revokedAt: new Date() },
    })
    const email = await givePassword(kefir)
    const refused = await exchange(ticket(kefir)).expect(403)
    const { linkToken } = (refused.body as { error: { details: { linkToken: string } } }).error
      .details
    const linked = await request(server())
      .post('/v1/auth/staff/pos-link')
      .send({ linkToken, email, password: PASSWORD })
      .expect(200)
    expect(await venuesOf((linked.body as Tokens).accessToken)).toEqual(
      [kefir.tenantId, sushi.tenantId].sort(),
    )
  })

  it('без новых билетов доступ кончается сам; новый билет продлевает', async () => {
    const { accessToken, refreshToken } = await signIn(ticket(kefir))
    const until = (await accessOf(kefir))?.expiresAt.getTime() ?? 0
    expect(Math.round((until - Date.now()) / 86_400_000)).toBe(30)

    await prisma.posOwnerAccess.updateMany({
      where: { tenantId: kefir.tenantId },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    })
    await request(server())
      .get('/v1/auth/staff/venues')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(401)
    await request(server()).post('/v1/auth/refresh').send({ refreshToken }).expect(401)
    await signIn(ticket(kefir))
  })
})

describe('Переключатель заведений', () => {
  it('один вход готовит оба заведения; переход даёт обычную сессию владельца там', async () => {
    const first = await signIn(ticket(kefir), [ticket(sushi)])
    expect(await venuesOf(first.accessToken)).toEqual([kefir.tenantId, sushi.tenantId].sort())

    const response = await switchTo(first.accessToken, sushi.tenantId).expect(200)
    const second = response.body as Tokens
    expect(second.subject).toMatchObject({ staffId: sushi.ownerId, tenantId: sushi.tenantId })
    // Токен по-прежнему на ОДНО заведение: изоляция держится на нём же.
    expect(verifyAccessToken(second.accessToken, SECRET).tenantId).toBe(sushi.tenantId)
    // После ротации это всё ещё сессия владельца сети: обратно — без POSik.
    const renewed = await request(server())
      .post('/v1/auth/refresh')
      .send({ refreshToken: second.refreshToken })
      .expect(200)
    await switchTo((renewed.body as Tokens).accessToken, kefir.tenantId).expect(200)
  })

  it('чужое заведение не видно и не открывается, даже с верным номером', async () => {
    await signIn(ticket(stranger, { sub: randomUUID() }))
    const { accessToken } = await signIn(ticket(kefir), [ticket(sushi)])
    expect(await venuesOf(accessToken)).not.toContain(stranger.tenantId)
    await switchTo(accessToken, stranger.tenantId).expect(404)
    await switchTo(accessToken, randomUUID()).expect(404)
  })

  it('двое на одной строке владельца: заведения первого второму не видны', async () => {
    await signIn(ticket(kefir), [ticket(sushi)])
    const partner = await signIn(ticket(kefir, { sub: randomUUID() }))
    expect(await venuesOf(partner.accessToken)).toEqual([kefir.tenantId])
    await switchTo(partner.accessToken, sushi.tenantId).expect(404)
  })

  it('вход по паролю одного заведения сеть не открывает', async () => {
    await signIn(ticket(kefir), [ticket(sushi)])
    const email = await givePassword(kefir)
    const response = await request(server())
      .post('/v1/auth/staff/login')
      .send({ email, password: PASSWORD })
      .expect(200)
    const { accessToken } = response.body as Tokens
    expect(await venuesOf(accessToken)).toEqual([])
    await switchTo(accessToken, sushi.tenantId).expect(404)
  })

  it('билет соседа с чужим ключом связки или на другого человека заведение не добавляет', async () => {
    const { accessToken } = await signIn(ticket(kefir), [
      ticket(sushi, {}, kefir.linkSecret),
      ticket(stranger, { sub: randomUUID() }),
      'мусор-вместо-билета-мусор-вместо-билета',
    ])
    expect(await venuesOf(accessToken)).toEqual([kefir.tenantId])
    expect(await accessOf(sushi)).toBeNull()
    expect(await accessOf(stranger)).toBeNull()
  })

  it('связка кассы отозвана — заведение пропадает из переключателя', async () => {
    const { accessToken } = await signIn(ticket(kefir), [ticket(sushi)])
    await prisma.posLink.updateMany({
      where: { tenantId: sushi.tenantId },
      data: { isActive: false, revokedAt: new Date() },
    })
    expect(await venuesOf(accessToken)).toEqual([kefir.tenantId])
    await switchTo(accessToken, sushi.tenantId).expect(404)
  })

  it('владелец там отключён или понижен — перехода нет', async () => {
    const { accessToken } = await signIn(ticket(kefir), [ticket(sushi)])
    await prisma.staff.update({ where: { id: sushi.ownerId }, data: { role: 'MANAGER' } })
    await switchTo(accessToken, sushi.tenantId).expect(404)
    await prisma.staff.update({
      where: { id: sushi.ownerId },
      data: { role: 'OWNER', isActive: false },
    })
    await switchTo(accessToken, sushi.tenantId).expect(404)
  })

  it('менеджер видит только своё: переключателя для него нет', async () => {
    await signIn(ticket(kefir), [ticket(sushi)])
    const token = signAccessToken(
      { tenantId: kefir.tenantId, actorId: kefir.managerId, role: 'MANAGER' },
      SECRET,
    )
    await request(server())
      .get('/v1/auth/staff/venues')
      .set('Authorization', `Bearer ${token}`)
      .expect(403)
    await switchTo(token, sushi.tenantId).expect(403)
  })

  it('без входа и с лишним полем — отказ', async () => {
    await request(server()).get('/v1/auth/staff/venues').expect(401)
    const { accessToken } = await signIn(ticket(kefir))
    await request(server())
      .post('/v1/auth/staff/venues/switch')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ tenantId: kefir.tenantId, staffId: stranger.ownerId })
      .expect(400)
  })
})

describe('Права базы', () => {
  it('роль приложения вызывает функцию, посторонний — нет', async () => {
    const rows = await prisma.$queryRaw<Array<{ app: boolean; open: boolean }>>`
      SELECT has_function_privilege('positive_app', 'owner_network_venues(text,text,text)', 'execute') AS app,
             EXISTS (
               SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
               WHERE p.proname = 'owner_network_venues' AND a.grantee = 0
             ) AS open
    `
    expect(rows[0]).toEqual({ app: true, open: false })
  })
})
