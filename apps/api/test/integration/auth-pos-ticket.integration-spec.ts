import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { POS_TICKET_AUDIENCE, POS_TICKET_ISSUER, posTicketKey } from '../../src/auth/pos-ticket'
import { resetEnvCache } from '../../src/common/config/env'
import { PrismaService } from '../../src/core/prisma.service'

import { createTenant } from './ledger-test-context'

/**
 * Вход из POSik по билету, без пароля (15.12.2026).
 *
 * Главное здесь — что билет не открывает больше, чем пароль того же человека:
 * только своё заведение, только по одному разу, только минуту, и только тот,
 * кто есть в «Команде».
 */

const SECRET = 'pos-ticket-access-secret-not-used-anywhere-else'
const TICKET_SECRET = 'pos-ticket-shared-secret-not-used-anywhere-else'

let app: INestApplication
let prisma: PrismaService
let tenantId: string
let otherTenantId: string
let merchantId: string
let linkSecret: string
let ownerId: string
let ownerEmail: string
let otherEmail: string

const server = (): Server => app.getHttpServer() as Server

const ticket = (
  claims: Record<string, unknown> = {},
  options: jwt.SignOptions = {},
  key = posTicketKey(TICKET_SECRET, linkSecret),
): string =>
  jwt.sign(
    { sub: 'pos-user-1', email: ownerEmail, mid: merchantId, vid: 'pos-venue-1', ...claims },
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
  otherEmail = `owner-${stamp}@other.example`

  const owner = await prisma.staff.create({
    data: { tenantId, role: 'OWNER', displayName: 'Владелец Кефира', email: ownerEmail },
    select: { id: true },
  })
  ownerId = owner.id
  // Владелец СОСЕДНЕГО заведения лояльности: его почта билетом этой точки не открывается.
  await prisma.staff.create({
    data: {
      tenantId: otherTenantId,
      role: 'OWNER',
      displayName: 'Соседний владелец',
      email: otherEmail,
    },
  })
}, 60_000)

afterAll(async () => {
  delete process.env['POS_LOYALTY_TICKET_SECRET']
  resetEnvCache()
  await app.close()
})

describe('Вход по билету POSik', () => {
  it('верный билет даёт обычную сессию того же человека; id сессии — jti билета', async () => {
    const jti = randomUUID()
    // Почта в билете в другом регистре — сопоставление не должно на этом споткнуться.
    const response = await exchange(
      ticket({ email: ownerEmail.toUpperCase() }, { jwtid: jti }),
    ).expect(200)
    const body = response.body as {
      refreshToken: string
      subject: { staffId: string; role: string; tenantId: string }
    }

    expect(body.subject).toMatchObject({ staffId: ownerId, role: 'OWNER', tenantId })
    const session = await prisma.session.findUnique({ where: { id: jti } })
    expect(session?.staffId).toBe(ownerId)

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

  it('человека с такой почтой в заведении нет — понятный 403, сотрудник не заводится', async () => {
    const stranger = `nobody-${randomUUID().slice(0, 8)}@kefir.example`
    const response = await exchange(ticket({ email: stranger })).expect(403)

    expect((response.body as { error: { code: string } }).error.code).toBe('POS_TICKET_NO_STAFF')
    expect(await prisma.staff.count({ where: { email: stranger } })).toBe(0)
  })

  it('почта владельца другого заведения лояльности билетом этой точки не открывается', async () => {
    await exchange(ticket({ email: otherEmail })).expect(403)
  })

  it('уволенный сотрудник по билету не входит', async () => {
    const email = `fired-${randomUUID().slice(0, 8)}@kefir.example`
    await prisma.staff.create({
      data: { tenantId, role: 'MANAGER', displayName: 'Уволенный', email, isActive: false },
    })
    await exchange(ticket({ email })).expect(403)
  })

  it('тело с лишним полем отвергается целиком', async () => {
    await request(server())
      .post('/v1/auth/staff/pos-ticket')
      .send({ ticket: ticket(), tenantId: otherTenantId })
      .expect(400)
  })
})
