import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { hashPin } from '../../src/auth/pin'
import { POS_TICKET_AUDIENCE, POS_TICKET_ISSUER, posTicketKey } from '../../src/auth/pos-ticket'
import { resetEnvCache } from '../../src/common/config/env'
import { signAccessToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'

import { createTenant } from './ledger-test-context'

/**
 * Вход из POSik по билету, без пароля (15.12.2026), с явной связкой учёток.
 *
 * Главное здесь — что билет не открывает больше, чем пароль того же человека:
 * человек POSitive связывается с сотрудником заведения ТОЛЬКО паролем этого
 * сотрудника, по почте ничего не сопоставляется, билет — одноразовый и на минуту.
 */

const SECRET = 'pos-ticket-access-secret-not-used-anywhere-else'
const TICKET_SECRET = 'pos-ticket-shared-secret-not-used-anywhere-else'
const PASSWORD = 'пароль-сотрудника-кефира'
const OTHER_PASSWORD = 'пароль-соседнего-владельца'

let app: INestApplication
let prisma: PrismaService
let tenantId: string
let otherTenantId: string
let merchantId: string
let linkSecret: string
let ownerId: string
let managerId: string
let ownerEmail: string
let managerEmail: string
let otherEmail: string
let otherOwnerId: string

const server = (): Server => app.getHttpServer() as Server

const ticket = (
  claims: Record<string, unknown> = {},
  options: jwt.SignOptions = {},
  key = posTicketKey(TICKET_SECRET, linkSecret),
): string =>
  jwt.sign(
    {
      sub: 'pos-user-1',
      mid: merchantId,
      vid: 'pos-venue-1',
      ...claims,
    },
    key,
    {
      algorithm: 'HS256',
      issuer: POS_TICKET_ISSUER,
      audience: POS_TICKET_AUDIENCE,
      expiresIn: 60,
      jwtid: randomUUID(),
      ...options,
    },
  )

const exchange = (value: string) =>
  request(server()).post('/v1/auth/staff/pos-ticket').send({ ticket: value })

const link = (linkToken: string, email: string, password: string) =>
  request(server()).post('/v1/auth/staff/pos-link').send({ linkToken, email, password })

/** Отказ «нужна привязка» и пропуск из него. */
const linkTokenFor = async (value: string): Promise<string> => {
  const response = await exchange(value).expect(403)
  const body = response.body as { error: { code: string; details: { linkToken: string } } }
  expect(body.error.code).toBe('POS_TICKET_LINK_REQUIRED')
  return body.error.details.linkToken
}

const posUserOf = async (id: string): Promise<string | null> =>
  (await prisma.staff.findUnique({ where: { id }, select: { posUserId: true } }))?.posUserId ?? null

const addStaff = async (
  tenant: string,
  role: 'OWNER' | 'MANAGER',
  email: string,
  password: string,
): Promise<string> =>
  (
    await prisma.staff.create({
      data: {
        tenantId: tenant,
        role,
        displayName: `${role} ${email}`,
        email,
        passwordHash: await hashPin(password),
      },
      select: { id: true },
    })
  ).id

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  process.env['POS_LOYALTY_TICKET_SECRET'] = TICKET_SECRET
  resetEnvCache()

  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()

  prisma = moduleRef.get(PrismaService)
  tenantId = await createTenant(prisma)
  otherTenantId = await createTenant(prisma)

  merchantId = `pos-${randomUUID().slice(0, 8)}`
  linkSecret = `link-${randomUUID()}`
  await prisma.posLink.create({
    data: { tenantId, posMerchantId: merchantId, webhookSecret: linkSecret },
  })

  const stamp = randomUUID().slice(0, 8)
  ownerEmail = `owner-${stamp}@kefir.example`
  managerEmail = `manager-${stamp}@kefir.example`
  otherEmail = `owner-${stamp}@other.example`
  ownerId = await addStaff(tenantId, 'OWNER', ownerEmail, PASSWORD)
  managerId = await addStaff(tenantId, 'MANAGER', managerEmail, PASSWORD)
  // Владелец СОСЕДНЕГО заведения лояльности: его пароль билетом этой точки не привязывается.
  otherOwnerId = await addStaff(otherTenantId, 'OWNER', otherEmail, OTHER_PASSWORD)
}, 60_000)

afterAll(async () => {
  delete process.env['POS_LOYALTY_TICKET_SECRET']
  resetEnvCache()
  await app.close()
})

describe('Вход по билету POSik: привязка паролем, дальше без пароля', () => {
  it('без связки — 403 с пропуском; по почте не сопоставляется, сотрудник не заводится', async () => {
    // Почта в билете совпадает с почтой владельца — и всё равно без связки не пускает.
    await linkTokenFor(ticket({ sub: 'pos-user-by-email', email: ownerEmail }))
    expect(await prisma.staff.count({ where: { tenantId } })).toBe(2)
  })

  it('неверный пароль при привязке — 401, связки нет', async () => {
    const pass = await linkTokenFor(ticket())
    await link(pass, ownerEmail, 'совсем-не-тот-пароль').expect(401)
    expect(await posUserOf(ownerId)).toBeNull()
  })

  it('почта и пароль СОСЕДНЕГО заведения к этой точке не привязываются', async () => {
    const pass = await linkTokenFor(ticket())
    const response = await link(pass, otherEmail, OTHER_PASSWORD).expect(403)
    expect((response.body as { error: { code: string } }).error.code).toBe('POS_LINK_OTHER_TENANT')
  })

  it('пропуск, подписанный ключом токенов доступа, — 401', async () => {
    const forged = jwt.sign({ tenantId, posUserId: 'pos-user-1', posVenueId: 'v' }, SECRET, {
      audience: 'positive-loyalty-pos-link',
    })
    await link(forged, ownerEmail, PASSWORD).expect(401)
  })

  it('привязка паролем: сессия и связка; дальше билет пускает без пароля', async () => {
    const pass = await linkTokenFor(ticket())
    const linked = await link(pass, ownerEmail, PASSWORD).expect(200)
    expect((linked.body as { subject: { staffId: string } }).subject.staffId).toBe(ownerId)
    expect(await posUserOf(ownerId)).toBe('pos-user-1')
    // Пропуск одноразовый, как и билет: второй раз — отказ со своим кодом.
    const again = await link(pass, ownerEmail, PASSWORD).expect(401)
    expect((again.body as { error: { code: string } }).error.code).toBe('POS_LINK_EXPIRED')

    const jti = randomUUID()
    const response = await exchange(ticket({}, { jwtid: jti })).expect(200)
    const body = response.body as {
      refreshToken: string
      subject: { staffId: string; role: string }
    }
    expect(body.subject).toMatchObject({ staffId: ownerId, role: 'OWNER' })
    expect((await prisma.session.findUnique({ where: { id: jti } }))?.staffId).toBe(ownerId)

    // Сессия настоящая: обновляется, как после входа по паролю.
    await request(server())
      .post('/v1/auth/refresh')
      .send({ refreshToken: body.refreshToken })
      .expect(200)
  })

  it('повторный обмен того же билета — отказ', async () => {
    const value = ticket()
    await exchange(value).expect(200)
    const second = await exchange(value).expect(401)
    expect(JSON.stringify(second.body)).not.toMatch(/использован|jti/i)
  })

  it('просроченный билет — отказ', async () => {
    // Выписан две минуты назад на минуту: срок считается от iat.
    await exchange(ticket({ iat: Math.floor(Date.now() / 1000) - 120 })).expect(401)
  })

  it('чужая подпись — отказ: один общий секрет, один ключ связки', async () => {
    await exchange(ticket({}, {}, TICKET_SECRET)).expect(401)
    await exchange(ticket({}, {}, linkSecret)).expect(401)
  })

  it('отозванная связка кассы — отказ', async () => {
    const mid = `pos-${randomUUID().slice(0, 8)}`
    const secret = `link-${randomUUID()}`
    await prisma.posLink.create({
      data: {
        tenantId,
        posMerchantId: mid,
        webhookSecret: secret,
        isActive: false,
        revokedAt: new Date(),
      },
    })
    await exchange(ticket({ mid }, {}, posTicketKey(TICKET_SECRET, secret))).expect(401)
  })

  it('связка переезжает: сотрудник отключён — привязка к другому снимает старую', async () => {
    const pass = await linkTokenFor(ticket({ sub: 'pos-user-2' }))
    await link(pass, managerEmail, PASSWORD).expect(200)
    expect(await posUserOf(managerId)).toBe('pos-user-2')

    await prisma.staff.update({ where: { id: managerId }, data: { isActive: false } })
    const email = `second-${randomUUID().slice(0, 8)}@kefir.example`
    const secondId = await addStaff(tenantId, 'MANAGER', email, PASSWORD)
    const again = await linkTokenFor(ticket({ sub: 'pos-user-2' }))
    await link(again, email, PASSWORD).expect(200)

    expect(await posUserOf(secondId)).toBe('pos-user-2')
    expect(await posUserOf(managerId)).toBeNull()
    await prisma.staff.update({ where: { id: managerId }, data: { isActive: true } })
  })

  it('владелец снимает связку в «Команде» — следующий билет снова просит пароль', async () => {
    const owner = signAccessToken({ tenantId, actorId: ownerId, role: 'OWNER' }, SECRET, 600)
    const response = await request(server())
      .delete(`/v1/admin/staff/${ownerId}/pos-link`)
      .set('Authorization', `Bearer ${owner}`)
      .expect(200)
    expect((response.body as { posLinkedAt: string | null }).posLinkedAt).toBeNull()
    await linkTokenFor(ticket())
  })

  it('менеджер связку не снимает — только владелец', async () => {
    const manager = signAccessToken({ tenantId, actorId: managerId, role: 'MANAGER' }, SECRET, 600)
    await request(server())
      .delete(`/v1/admin/staff/${ownerId}/pos-link`)
      .set('Authorization', `Bearer ${manager}`)
      .expect(403)
  })

  it('связку чужого заведения снять нельзя — 404', async () => {
    const other = signAccessToken(
      { tenantId: otherTenantId, actorId: otherOwnerId, role: 'OWNER' },
      SECRET,
      600,
    )
    await request(server())
      .delete(`/v1/admin/staff/${ownerId}/pos-link`)
      .set('Authorization', `Bearer ${other}`)
      .expect(404)
  })

  it('тело с лишним полем отвергается целиком', async () => {
    await request(server())
      .post('/v1/auth/staff/pos-ticket')
      .send({ ticket: ticket(), tenantId: otherTenantId })
      .expect(400)
  })
})
