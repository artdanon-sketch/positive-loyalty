import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { AccountState } from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { hashPin } from '../../src/auth/pin'
import { signAccessToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'

import { createTenant } from './ledger-test-context'

/** Свой пароль в бэк-офисе: задать, сменить, чужого не тронуть. docs/02, раздел 1.6. */

const SECRET = 'account-password-secret-not-used-anywhere-else'
const OLD = 'old-password-1'
const NEW = 'brand-new-password-2'

let app: INestApplication
let prisma: PrismaService
let tenantId: string
let ownerId: string
let ownerEmail: string
let noPassId: string

const server = (): Server => app.getHttpServer() as Server
const tokenFor = (staffId: string, role = 'OWNER'): string =>
  signAccessToken({ tenantId, actorId: staffId, role }, SECRET, 600)

const setPassword = (token: string, body: object) =>
  request(server()).put('/v1/account/password').set('Authorization', `Bearer ${token}`).send(body)

const emailLogin = (email: string, password: string) =>
  request(server()).post('/v1/auth/staff/login').send({ email, password })

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET

  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()
  prisma = moduleRef.get(PrismaService)

  tenantId = await createTenant(prisma)
  ownerEmail = `owner-${Date.now()}@example.test`
  const owner = await prisma.staff.create({
    data: {
      tenantId,
      role: 'OWNER',
      displayName: 'Владелец',
      email: ownerEmail,
      passwordHash: await hashPin(OLD),
    },
    select: { id: true },
  })
  ownerId = owner.id
  const noPass = await prisma.staff.create({
    data: {
      tenantId,
      role: 'OWNER',
      displayName: 'Из POSik',
      email: `posik-${Date.now()}@example.test`,
    },
    select: { id: true },
  })
  noPassId = noPass.id
}, 60_000)

afterAll(async () => {
  await app.close()
})

describe('Свой аккаунт', () => {
  it('ПОКАЗЫВАЕТ ПОЧТУ И ЧТО ПАРОЛЬ ЗАДАН; БЕЗ ТОКЕНА — 401', async () => {
    const response = await request(server())
      .get('/v1/account')
      .set('Authorization', `Bearer ${tokenFor(ownerId)}`)
      .expect(200)
    expect(AccountState.parse(response.body)).toEqual({ email: ownerEmail, hasPassword: true })

    await request(server()).get('/v1/account').expect(401)
  })
})

describe('Смена пароля', () => {
  it('СМЕНИЛ — НОВЫЙ ПУСКАЕТ, СТАРЫЙ НЕТ', async () => {
    await emailLogin(ownerEmail, OLD).expect(200)

    await setPassword(tokenFor(ownerId), { currentPassword: OLD, newPassword: NEW }).expect(200)

    await emailLogin(ownerEmail, NEW).expect(200)
    await emailLogin(ownerEmail, OLD).expect(401)
  })

  it('неверный текущий — отказ, пароль не меняется', async () => {
    const response = await setPassword(tokenFor(ownerId), {
      currentPassword: 'not-the-password',
      newPassword: 'another-new-pass',
    }).expect(400)
    expect(JSON.stringify(response.body)).toContain('CURRENT_PASSWORD_INVALID')
    await emailLogin(ownerEmail, NEW).expect(200)
  })

  it('короткий новый пароль — 400', async () => {
    await setPassword(tokenFor(ownerId), { currentPassword: NEW, newPassword: 'short' }).expect(400)
  })

  it('ВЛАДЕЛЕЦ ИЗ POSik БЕЗ ПАРОЛЯ ЗАДАЁТ ПЕРВЫЙ — БЕЗ ТЕКУЩЕГО', async () => {
    const state = await setPassword(tokenFor(noPassId), { newPassword: 'first-password-9' }).expect(
      200,
    )
    expect(AccountState.parse(state.body).hasPassword).toBe(true)
  })
})
