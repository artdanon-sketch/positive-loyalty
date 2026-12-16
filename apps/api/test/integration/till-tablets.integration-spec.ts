import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { hashPin } from '../../src/auth/pin'
import { hashTabletSecret } from '../../src/auth/tablets.service'
import { signAccessToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'

import { createTenant } from './ledger-test-context'

/**
 * Планшет программы кассира: код → ключ → имя и PIN. docs/02, раздел 1.4.4.
 *
 * Сторожится граница: код одноразовый и срочный, ключ ничего не даёт без PIN,
 * планшет видит людей только своего заведения, а отключённый планшет теряет
 * доступ на следующем же запросе, а не через восемь часов.
 */

const SECRET = 'till-tablets-secret-not-used-anywhere-else'
const PIN = '4821'

let app: INestApplication
let prisma: PrismaService
let tenantId: string
let foreignCashierId: string
let ownerId: string
let cashierId: string
let ownerToken: string
let managerToken: string
let foreignOwnerToken: string

const server = (): Server => app.getHttpServer() as Server
const as = (token: string) => ({ Authorization: `Bearer ${token}` })

const invite = async (token = ownerToken): Promise<{ id: string; code: string }> => {
  const response = await request(server())
    .post('/v1/admin/tablets')
    .set(as(token))
    .send({ label: 'Планшет у стойки' })
    .expect(201)
  return response.body as { id: string; code: string }
}

const pair = (code: string) => request(server()).post('/v1/auth/tablet/pair').send({ code })

const paired = async (token = ownerToken): Promise<{ id: string; tabletKey: string }> => {
  const { id, code } = await invite(token)
  const response = await pair(code).expect(200)
  return { id, tabletKey: (response.body as { tabletKey: string }).tabletKey }
}

const roster = (tabletKey: string) =>
  request(server()).post('/v1/auth/tablet/staff').send({ tabletKey })

const login = (tabletKey: string, staffId: string, pin = PIN) =>
  request(server()).post('/v1/auth/tablet/login').send({ tabletKey, staffId, pin })

const codeOf = (body: unknown): string => (body as { error: { code: string } }).error.code

const addStaff = async (
  tenant: string,
  role: 'OWNER' | 'MANAGER' | 'CASHIER',
  displayName: string,
  pin: string | null,
): Promise<string> =>
  (
    await prisma.staff.create({
      data: {
        tenantId: tenant,
        role,
        displayName,
        pinHash: pin === null ? null : await hashPin(pin),
      },
      select: { id: true },
    })
  ).id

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
  const foreignTenantId = await createTenant(prisma)

  ownerId = await addStaff(tenantId, 'OWNER', 'Владелец', PIN)
  cashierId = await addStaff(tenantId, 'CASHIER', 'Нок', PIN)
  const managerId = await addStaff(tenantId, 'MANAGER', 'Анна', PIN)
  await addStaff(tenantId, 'CASHIER', 'Без PIN', null)
  const foreignOwnerId = await addStaff(foreignTenantId, 'OWNER', 'Сосед', null)
  foreignCashierId = await addStaff(foreignTenantId, 'CASHIER', 'Чужой кассир', PIN)

  ownerToken = signAccessToken({ tenantId, actorId: ownerId, role: 'OWNER' }, SECRET)
  managerToken = signAccessToken({ tenantId, actorId: managerId, role: 'MANAGER' }, SECRET)
  foreignOwnerToken = signAccessToken(
    { tenantId: foreignTenantId, actorId: foreignOwnerId, role: 'OWNER' },
    SECRET,
  )
}, 60_000)

afterAll(async () => {
  await app.close()
})

describe('Подключение планшета', () => {
  it('код подключает один раз; в базе ни кода, ни ключа в открытом виде', async () => {
    const { id, code } = await invite()
    const first = await pair(code).expect(200)
    const { tabletKey } = first.body as { tabletKey: string }

    const again = await pair(code).expect(400)
    expect(codeOf(again.body)).toBe('TABLET_CODE_INVALID')

    const row = await prisma.tillTablet.findFirstOrThrow({ where: { id } })
    expect(row.pairCodeHash).toBeNull()
    expect(row.keyHash).toBe(hashTabletSecret(tabletKey))
    expect(JSON.stringify(row)).not.toContain(tabletKey)
  })

  it('два одновременных обмена одного кода: ключ получает один', async () => {
    const { code } = await invite()
    const answers = await Promise.all([1, 2, 3, 4].map(() => pair(code)))

    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400, 400, 400])
  })

  it('просроченный код не подходит', async () => {
    const { id, code } = await invite()
    await prisma.tillTablet.update({
      where: { id },
      data: { pairExpiresAt: new Date(Date.now() - 1_000) },
    })

    expect(codeOf((await pair(code).expect(400)).body)).toBe('TABLET_CODE_INVALID')
  })

  it('код принимается строчными и с разделителем — как его продиктовали', async () => {
    const { code } = await invite()

    await pair(`${code.slice(0, 4).toLowerCase()} · ${code.slice(4)}`).expect(200)
  })

  it('подключили тот же планшет заново — прежний ключ гаснет, чужой не трогается', async () => {
    const old = await paired()
    const foreign = await paired(foreignOwnerToken)

    for (const replaces of [old.tabletKey, foreign.tabletKey]) {
      const { code } = await invite()
      await request(server()).post('/v1/auth/tablet/pair').send({ code, replaces }).expect(200)
    }

    expect(codeOf((await roster(old.tabletKey).expect(401)).body)).toBe('TABLET_REVOKED')
    await roster(foreign.tabletKey).expect(200)
  })

  it('выдаёт код только владелец', async () => {
    await request(server())
      .post('/v1/admin/tablets')
      .set(as(managerToken))
      .send({ label: 'Мой' })
      .expect(403)
    await request(server()).post('/v1/admin/tablets').send({ label: 'Мой' }).expect(401)
  })
})

describe('Вход с планшета', () => {
  it('список — кассиры и менеджеры с PIN, без владельца и чужих', async () => {
    const { tabletKey } = await paired()
    const body = (await roster(tabletKey).expect(200)).body as {
      label: string
      staff: Array<{ displayName: string }>
    }

    expect(body.label).toBe('Планшет у стойки')
    expect(body.staff.map((person) => person.displayName)).toEqual(['Анна', 'Нок'])
    expect(JSON.stringify(body)).not.toMatch(/pin|hash/i)
  })

  it('имя и PIN открывают кассу', async () => {
    const { tabletKey } = await paired()
    const tokens = (await login(tabletKey, cashierId).expect(200)).body as {
      accessToken: string
      subject: { staffId: string; role: string }
    }

    expect(tokens.subject).toMatchObject({ staffId: cashierId, role: 'CASHIER' })
    await request(server()).get('/v1/pos/config').set(as(tokens.accessToken)).expect(200)
  })

  it('владелец и сотрудник другого заведения не входят даже с верным PIN', async () => {
    const { tabletKey } = await paired()

    expect(codeOf((await login(tabletKey, ownerId).expect(401)).body)).toBe('PIN_INVALID')
    expect(codeOf((await login(tabletKey, foreignCashierId).expect(401)).body)).toBe('PIN_INVALID')
  })

  it('пять неверных PIN запирают вход, верный шестым не проходит', async () => {
    const { tabletKey } = await paired()
    const staffId = await addStaff(tenantId, 'CASHIER', 'Перебор', PIN)

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await login(tabletKey, staffId, '9999').expect(401)
    }

    await login(tabletKey, staffId).expect(401)
  })
})

describe('Отключение планшета', () => {
  it('режет доступ сразу: список, вход, живой токен и обновление сессии', async () => {
    const { id, tabletKey } = await paired()
    const tokens = (await login(tabletKey, cashierId).expect(200)).body as {
      accessToken: string
      refreshToken: string
    }

    await request(server()).delete(`/v1/admin/tablets/${id}`).set(as(ownerToken)).expect(204)

    expect(codeOf((await roster(tabletKey).expect(401)).body)).toBe('TABLET_REVOKED')
    expect(codeOf((await login(tabletKey, cashierId).expect(401)).body)).toBe('TABLET_REVOKED')
    await request(server()).get('/v1/pos/config').set(as(tokens.accessToken)).expect(401)
    await request(server())
      .post('/v1/auth/refresh')
      .send({ refreshToken: tokens.refreshToken })
      .expect(401)
  })

  it('отключение одного планшета не трогает другой, обновление сессии сохраняет привязку', async () => {
    const lost = await paired()
    const kept = await paired()
    const first = (await login(kept.tabletKey, cashierId).expect(200)).body as {
      refreshToken: string
    }

    await request(server()).delete(`/v1/admin/tablets/${lost.id}`).set(as(ownerToken)).expect(204)

    const renewed = (
      await request(server())
        .post('/v1/auth/refresh')
        .send({ refreshToken: first.refreshToken })
        .expect(200)
    ).body as { accessToken: string }
    await request(server()).get('/v1/pos/config').set(as(renewed.accessToken)).expect(200)

    await request(server()).delete(`/v1/admin/tablets/${kept.id}`).set(as(ownerToken)).expect(204)
    await request(server()).get('/v1/pos/config').set(as(renewed.accessToken)).expect(401)
  })

  it('чужой планшет не виден и не отключается', async () => {
    const { id, tabletKey } = await paired()

    await request(server()).delete(`/v1/admin/tablets/${id}`).set(as(foreignOwnerToken)).expect(404)
    const list = await request(server())
      .get('/v1/admin/tablets')
      .set(as(foreignOwnerToken))
      .expect(200)
    expect((list.body as Array<{ id: string }>).map((row) => row.id)).not.toContain(id)
    await roster(tabletKey).expect(200)
  })

  it('в списке владельца — только подключённые', async () => {
    const pending = await invite()
    const live = await paired()
    const ids = (
      (await request(server()).get('/v1/admin/tablets').set(as(ownerToken)).expect(200))
        .body as Array<{ id: string }>
    ).map((row) => row.id)

    expect(ids).toContain(live.id)
    expect(ids).not.toContain(pending.id)
  })
})
