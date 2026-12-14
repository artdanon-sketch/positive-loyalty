/**
 * ТЕСТ-СТРАЖ: свой бот заведения глазами гостя — под РОЛЬЮ ПРИЛОЖЕНИЯ.
 *
 * 15.12.2026: «Получать сообщения от заведения» отвечало «нет бота» всем заведениям,
 * даже с ботом, — кнопка исчезала. VenueBot читался простым запросом, а политика
 * tenant_isolation на таблице принудительная: positive_app без app.tenant_id строку
 * не видит. Тесты, ходящие владельцем таблиц, этого не ловили — владельца RLS не
 * касается (шапка ledger-app-role). Здесь API поднят на соединении positive_app.
 */
import { randomInt } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { GuestWallet, VenueBotInvite } from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { resetEnvCache } from '../../src/common/config/env'
import { signGuestToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'

import { createTenant } from './ledger-test-context'

const SECRET = 'venue-bot-app-role-secret-not-used-elsewhere'

const appRoleUrl = (): string => {
  const explicit = process.env['DATABASE_URL_TEST_APP_ROLE']
  if (typeof explicit === 'string' && explicit.trim().length > 0) {
    return explicit
  }
  throw new Error(
    'Не задан DATABASE_URL_TEST_APP_ROLE — строка подключения под ролью positive_app. ' +
      'Без неё RLS не проверяется: тесты ходят владельцем, а владельца политики не касаются.',
  )
}

let ownerModule: TestingModule
let owner: PrismaService
let app: INestApplication
let withBotId: string
let withoutBotId: string
let guestId: string

const server = (): Server => app.getHttpServer() as Server
const guest = (): string => `Bearer ${signGuestToken({ guestId }, SECRET)}`

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET
  resetEnvCache()

  // Данные заводит владелец таблиц: так проще, и RLS проверяется там, где читает API.
  ownerModule = await Test.createTestingModule({ providers: [PrismaService] }).compile()
  await ownerModule.init()
  owner = ownerModule.get(PrismaService)

  withBotId = await createTenant(owner)
  withoutBotId = await createTenant(owner)
  await owner.venueBot.create({
    data: { tenantId: withBotId, token: 'test-only-not-a-token', username: 'app_role_test_bot' },
  })

  const created = await owner.guest.create({
    data: { phoneE164: `+66${String(randomInt(100_000_000, 999_999_999))}`, locale: 'ru' },
    select: { id: true },
  })
  guestId = created.id
  for (const tenantId of [withBotId, withoutBotId]) {
    await owner.membership.create({ data: { guestId, tenantId, source: 'ORGANIC' } })
  }

  const previous = process.env['DATABASE_URL']
  process.env['DATABASE_URL'] = appRoleUrl()
  try {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('v1', { exclude: ['health'] })
    await app.init()
  } finally {
    if (previous === undefined) {
      delete process.env['DATABASE_URL']
    } else {
      process.env['DATABASE_URL'] = previous
    }
  }
}, 60_000)

afterAll(async () => {
  await app?.close()
  await ownerModule?.close()
})

describe('Свой бот заведения под positive_app', () => {
  it('оснастка не вырождена: без контура заведения бот не виден', async () => {
    const appPrisma = app.get(PrismaService)
    expect(await appPrisma.venueBot.findFirst({ where: { tenantId: withBotId } })).toBeNull()
  })

  it('кошелёк (detail=1): у заведения с ботом venueBot — true, без бота — false', async () => {
    const response = await request(server())
      .get('/v1/guest/wallet?detail=1')
      .set('Authorization', guest())
      .expect(200)
    const wallet = GuestWallet.parse(response.body)

    expect(wallet.memberships.find((item) => item.tenantId === withBotId)?.venueBot).toBe(true)
    expect(wallet.memberships.find((item) => item.tenantId === withoutBotId)?.venueBot).toBe(false)
  })

  it('приглашение: с ботом — ссылка t.me, без бота — 404', async () => {
    const ok = await request(server())
      .post(`/v1/guest/venues/${withBotId}/bot/invite`)
      .set('Authorization', guest())
      .send({})
      .expect(201)
    expect(VenueBotInvite.parse(ok.body).url).toMatch(/^https:\/\/t\.me\/app_role_test_bot\?start=/)

    await request(server())
      .post(`/v1/guest/venues/${withoutBotId}/bot/invite`)
      .set('Authorization', guest())
      .send({})
      .expect(404)
  })
})
