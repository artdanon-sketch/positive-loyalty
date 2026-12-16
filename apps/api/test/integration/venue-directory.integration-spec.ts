import { randomInt } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { GuestVenueDirectory, parseProgramConfig } from '@positive/contracts'
import type { DirectoryVenue } from '@positive/contracts'
import { Client } from 'pg'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signAccessToken, signGuestToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'
import { earnedTier } from '../../src/core/tiers'
import { JOIN_LIMIT } from '../../src/identity/guest-join.service'

import { createTenant } from './ledger-test-context'

/**
 * Список заведений в приложении гостя. docs/02, разделы 2.4 и 5.6.9.
 *
 * Полигон: «Открытое» — включило показ, с лестницей статусов и приветственными
 * баллами; «Закрытое» — показ не включало; «На паузе» — включило, но не работает.
 * Гость без участий и гость, уже бывший в «Открытом» до списка.
 */

const SECRET = 'venue-directory-secret-not-used-anywhere-else'

let app: INestApplication
let prisma: PrismaService
let listedId: string
let unlistedId: string
let pausedId: string
let neighbourId: string
let brokenId: string
let newcomerId: string
let regularId: string

const server = (): Server => app.getHttpServer() as Server
const bearer = (token: string): string => `Bearer ${token}`
const staff = (tenantId: string, role: string): string =>
  bearer(signAccessToken({ tenantId, actorId: null, role }, SECRET))
const guest = (guestId: string): string => bearer(signGuestToken({ guestId }, SECRET))

const directory = (guestId: string) =>
  request(server()).get('/v1/guest/venues').set('Authorization', guest(guestId))

const join = (guestId: string, tenantId: string, body: object = {}) =>
  request(server())
    .post(`/v1/guest/venues/${tenantId}/join`)
    .set('Authorization', guest(guestId))
    .send(body)

const setListed = (tenantId: string, role: string, listed: boolean) =>
  request(server())
    .put('/v1/admin/settings/program/directory')
    .set('Authorization', staff(tenantId, role))
    .send({ listed })

const createGuest = async (): Promise<string> => {
  const created = await prisma.guest.create({
    data: { phoneE164: `+66${String(randomInt(100_000_000, 999_999_999))}`, locale: 'ru' },
    select: { id: true },
  })
  return created.id
}

const venueIn = async (guestId: string, tenantId: string): Promise<DirectoryVenue | undefined> => {
  const response = await directory(guestId).expect(200)
  return GuestVenueDirectory.parse(response.body).items.find((item) => item.tenantId === tenantId)
}

beforeAll(async () => {
  process.env['ACCESS_TOKEN_SECRET'] = SECRET

  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('v1', { exclude: ['health'] })
  await app.init()

  prisma = moduleRef.get(PrismaService)

  listedId = await createTenant(prisma)
  unlistedId = await createTenant(prisma)
  pausedId = await createTenant(prisma)

  await prisma.tenant.update({
    where: { id: listedId },
    data: {
      settings: {
        baseEarnRate: 3,
        welcomeBonus: { enabled: true, amount: 5_000, trigger: 'ON_FIRST_PURCHASE' },
        tiers: [
          { id: 'guest', name: 'Гость', earnRate: 7, redeemRate: 20 },
          {
            id: 'gold',
            name: 'Золото',
            earnRate: 15,
            redeemRate: 50,
            conditions: [{ type: 'VISITS_TOTAL', gt: 5 }],
          },
          // Скрытый статус без условий даётся только руками — новичку не ставка.
          { id: 'vip', name: 'VIP', earnRate: 30, redeemRate: 100, hidden: true },
        ],
        profile: { address: 'Ката, Пхукет' },
      },
    },
  })
  await prisma.tenant.update({
    where: { id: pausedId },
    data: { status: 'PAUSED', settings: { directory: { listed: true } } },
  })

  // Сосед — тоже в списке: его владелец и наш не должны задевать друг друга.
  neighbourId = await createTenant(prisma)
  await prisma.tenant.update({
    where: { id: neighbourId },
    data: { settings: { directory: { listed: true } } },
  })

  // Показ включён, но настройки не разбираются: в списке его нет — и вступить нельзя.
  brokenId = await createTenant(prisma)
  await prisma.tenant.update({
    where: { id: brokenId },
    data: {
      settings: {
        directory: { listed: true },
        welcomeBonus: { enabled: true, amount: 'много', trigger: 'ON_JOIN' },
      },
    },
  })

  newcomerId = await createGuest()
  regularId = await createGuest()
  await prisma.membership.create({
    data: { guestId: regularId, tenantId: listedId, source: 'ORGANIC' },
  })
})

afterAll(async () => {
  await app.close()
})

describe('Показ в списке: настройка владельца', () => {
  it('ПО УМОЛЧАНИЮ ВЫКЛЮЧЕН — БЕЗ СОГЛАСИЯ ЗАВЕДЕНИЯ В СПИСКЕ НЕТ', async () => {
    const response = await request(server())
      .get('/v1/admin/settings/program/directory')
      .set('Authorization', staff(listedId, 'OWNER'))
      .expect(200)

    expect(response.body).toEqual({ listed: false })
    expect(await venueIn(newcomerId, listedId)).toBeUndefined()
  })

  it('менеджер и кассир не включают и не читают — 403', async () => {
    await setListed(listedId, 'MANAGER', true).expect(403)
    await setListed(listedId, 'CASHIER', true).expect(403)
    await request(server())
      .get('/v1/admin/settings/program/directory')
      .set('Authorization', staff(listedId, 'MANAGER'))
      .expect(403)
  })

  it('лишнее поле и пустое тело — 400', async () => {
    await request(server())
      .put('/v1/admin/settings/program/directory')
      .set('Authorization', staff(listedId, 'OWNER'))
      .send({ listed: true, tenantId: unlistedId })
      .expect(400)
    await request(server())
      .put('/v1/admin/settings/program/directory')
      .set('Authorization', staff(listedId, 'OWNER'))
      .send({})
      .expect(400)
  })

  it('ВЛАДЕЛЕЦ ВКЛЮЧАЕТ — ОСТАЛЬНЫЕ НАСТРОЙКИ ЦЕЛЫ, ИЗМЕНЕНИЕ В АУДИТЕ', async () => {
    const saved = await setListed(listedId, 'OWNER', true).expect(200)
    expect(saved.body).toEqual({ listed: true })

    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id: listedId },
      select: { settings: true },
    })
    expect(tenant.settings).toMatchObject({
      baseEarnRate: 3,
      directory: { listed: true },
      welcomeBonus: { amount: 5_000 },
    })

    const rows = await prisma.$queryRaw<Array<{ oldValue: unknown; newValue: unknown }>>`
      SELECT "oldValue", "newValue" FROM "AuditLog"
      WHERE "tenantId" = ${listedId} AND "action" = 'PROGRAM_CONFIG_CHANGED'
    `
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual({ oldValue: { listed: false }, newValue: { listed: true } })
  })

  it('ЧУЖОЙ ВЛАДЕЛЕЦ МЕНЯЕТ ТОЛЬКО СВОЁ ЗАВЕДЕНИЕ', async () => {
    await setListed(unlistedId, 'OWNER', false).expect(200)

    const mine = await request(server())
      .get('/v1/admin/settings/program/directory')
      .set('Authorization', staff(listedId, 'OWNER'))
      .expect(200)
    expect(mine.body).toEqual({ listed: true })
  })

  it('ВЛАДЕЛЕЦ А ВЫКЛЮЧАЕТ ПОКАЗ — У СОСЕДА Б НИЧЕГО НЕ МЕНЯЕТСЯ', async () => {
    await setListed(listedId, 'OWNER', false).expect(200)

    expect(await venueIn(newcomerId, listedId)).toBeUndefined()
    expect(await venueIn(newcomerId, neighbourId)).toBeDefined()
    const neighbour = await request(server())
      .get('/v1/admin/settings/program/directory')
      .set('Authorization', staff(neighbourId, 'OWNER'))
      .expect(200)
    expect(neighbour.body).toEqual({ listed: true })

    await setListed(listedId, 'OWNER', true).expect(200)
  })
})

describe('Список для гостя', () => {
  it('ВИДНО ТОЛЬКО ВКЛЮЧИВШИХ И ОТКРЫТЫХ; ОБЕЩАНИЕ — ВХОДНОЙ СТАТУС И ПРИВЕТСТВИЕ', async () => {
    const response = await directory(newcomerId).expect(200)
    const { items } = GuestVenueDirectory.parse(response.body)
    const ids = items.map((item) => item.tenantId)

    expect(ids).toContain(listedId)
    expect(ids).not.toContain(unlistedId)
    expect(ids).not.toContain(pausedId)

    // Строгая схема ответа уже отвергла бы лишнее; здесь — что сказано именно то.
    expect(items.find((item) => item.tenantId === listedId)).toEqual({
      tenantId: listedId,
      brandName: expect.any(String) as string,
      address: 'Ката, Пхукет',
      mode: 'CASHBACK',
      earnRate: 7,
      welcome: { amount: 5_000, trigger: 'ON_FIRST_PURCHASE' },
      joined: false,
    })
  })

  it('detail=2 — вид заведения; detail=1 и без detail — прежние ответы (строгая схема APK 151 и старше)', async () => {
    const detailed = await request(server())
      .get('/v1/guest/venues?detail=2')
      .set('Authorization', guest(newcomerId))
      .expect(200)
    const venue = GuestVenueDirectory.parse(detailed.body).items.find(
      (item) => item.tenantId === listedId,
    )
    expect(venue?.vertical).toBe('RESTAURANT')

    // Ровно те поля, что знает APK 151: лишнее закрыло бы гостю экран «Заведения».
    const installed = await request(server())
      .get('/v1/guest/venues?detail=1')
      .set('Authorization', guest(newcomerId))
      .expect(200)
    for (const item of (installed.body as { items: object[] }).items) {
      expect(Object.keys(item).sort()).toEqual([
        'address',
        'brandName',
        'earnRate',
        'joined',
        'mode',
        'orderUrl',
        'tenantId',
        'welcome',
      ])
    }

    const plain = await directory(newcomerId).expect(200)
    const first = (plain.body as { items: Array<Record<string, unknown>> }).items[0]
    expect(first).not.toHaveProperty('vertical')
  })

  it('НЕРАЗБОРЧИВЫЕ НАСТРОЙКИ — НЕТ В СПИСКЕ И НЕ ВСТУПИТЬ: ОДНО ПРАВИЛО', async () => {
    expect(await venueIn(newcomerId, brokenId)).toBeUndefined()

    const response = await join(newcomerId, brokenId).expect(404)
    expect(response.body).toMatchObject({ error: { code: 'VENUE_NOT_LISTED' } })
  })

  it('гость, уже бывший в заведении, видит «вы участник»', async () => {
    expect((await venueIn(regularId, listedId))?.joined).toBe(true)
  })

  it('без входа — 401', async () => {
    await request(server()).get('/v1/guest/venues').expect(401)
  })

  it('токен сотрудника списка не открывает', async () => {
    const response = await request(server())
      .get('/v1/guest/venues')
      .set('Authorization', staff(listedId, 'OWNER'))
    expect([401, 403]).toContain(response.status)
  })
})

describe('Вступление из списка', () => {
  it('ГОСТЬ ВСТУПАЕТ БЕЗ КОДА — ИСТОЧНИК «ИЗ КАТАЛОГА», БАЛЛОВ НЕТ', async () => {
    const response = await join(newcomerId, listedId).expect(200)
    expect(response.body).toMatchObject({ tenantId: listedId, joined: true })

    const membership = await prisma.membership.findFirstOrThrow({
      where: { tenantId: listedId, guestId: newcomerId },
      select: { source: true, channelId: true, pointsBalance: true },
    })
    expect(membership).toEqual({ source: 'CATALOG', channelId: null, pointsBalance: 0 })
    expect((await venueIn(newcomerId, listedId))?.joined).toBe(true)
  })

  it('ПОВТОР БЕЗОПАСЕН: «уже гость», участие одно', async () => {
    const again = await join(newcomerId, listedId).expect(200)
    expect(again.body).toMatchObject({ joined: false })

    expect(
      await prisma.membership.count({ where: { tenantId: listedId, guestId: newcomerId } }),
    ).toBe(1)
  })

  it('постоянный гость остаётся при своём источнике', async () => {
    await join(regularId, listedId).expect(200)
    const membership = await prisma.membership.findFirstOrThrow({
      where: { tenantId: listedId, guestId: regularId },
      select: { source: true },
    })
    expect(membership.source).toBe('ORGANIC')
  })

  it('В ЗАВЕДЕНИЕ БЕЗ ПОКАЗА ИЛИ НА ПАУЗЕ БЕЗ КОДА НЕ ВСТУПИТЬ — 404', async () => {
    for (const tenantId of [unlistedId, pausedId]) {
      const response = await join(newcomerId, tenantId).expect(404)
      expect(response.body).toMatchObject({ error: { code: 'VENUE_NOT_LISTED' } })
    }

    expect(
      await prisma.membership.count({
        where: { guestId: newcomerId, tenantId: { in: [unlistedId, pausedId] } },
      }),
    ).toBe(0)
  })

  it('выключил показ — новых без ссылки не принимает, вступившие остаются', async () => {
    const late = await createGuest()
    await setListed(listedId, 'OWNER', false).expect(200)

    await join(late, listedId).expect(404)
    expect(await venueIn(newcomerId, listedId)).toBeUndefined()
    expect(
      await prisma.membership.count({ where: { tenantId: listedId, guestId: newcomerId } }),
    ).toBe(1)

    await setListed(listedId, 'OWNER', true).expect(200)
  })

  it('старая сборка с кодом источника работает как прежде: чужой код — 404', async () => {
    const response = await join(newcomerId, unlistedId, { channel: 'TBR2K7QX' }).expect(404)
    expect(response.body).toMatchObject({ error: { code: 'CHANNEL_NOT_FOUND' } })
  })
})

describe('Функция базы guest_venue_directory()', () => {
  it('БЕЗ ГОСТЯ ПУСТА — В ТЕНАНТНОМ КОНТУРЕ СПИСКА НЕ ПОЛУЧИТЬ', async () => {
    const rows = await prisma.forTenant(
      listedId,
      async (tx) => tx.$queryRaw<unknown[]>`SELECT * FROM guest_venue_directory()`,
    )
    expect(rows).toEqual([])
  })

  it('ЛЕСТНИЦА НАРУЖУ НЕ УХОДИТ — ТОЛЬКО СТАВКА ВХОДНОГО СТАТУСА', async () => {
    const rows = await prisma.forGuest(
      newcomerId,
      async (tx) =>
        tx.$queryRaw<Array<Record<string, unknown>>>`
        SELECT * FROM guest_venue_directory() WHERE id = ${listedId}`,
    )
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual([
      'address',
      'baseEarnRate',
      'brandName',
      'entryRate',
      'id',
      'joined',
      'mode',
      // Настройка заказа: режим и адрес сайта (миграция 20261215180000).
      'ordering',
      // Вид заведения для категорий приложения (миграция 20261216200000).
      'vertical',
      'welcomeBonus',
    ])
    // Паритет с кассой: функция выбирает тот же статус, что earnedTier для новичка.
    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id: listedId },
      select: { settings: true },
    })
    const newcomer = {
      tierId: null,
      tierManual: false,
      spentTotal: 0,
      visitsTotal: 0,
      referrals: 0,
    }
    const expected = earnedTier(parseProgramConfig(tenant.settings).tiers, newcomer)?.earnRate
    expect(rows[0]?.['entryRate']).toBe(expected)
    expect(expected).toBe(7)
  })

  it('роль без EXECUTE получает отказ', async () => {
    const url = process.env['DATABASE_URL_TEST_PLATFORM_ROLE']
    if (url === undefined || url.trim() === '') {
      throw new Error('Не задан DATABASE_URL_TEST_PLATFORM_ROLE — проверка прав не выполнится.')
    }
    const local = url.includes('127.0.0.1') || url.includes('localhost')
    const client = new Client({
      connectionString: url,
      ssl: local ? false : { rejectUnauthorized: false },
    })
    await client.connect()
    // CI гоняет тесты в своей схеме (DATABASE_SCHEMA) — прямой клиент её сам не знает.
    const schema = process.env['DATABASE_SCHEMA']?.trim() || 'public'
    try {
      await expect(
        client.query(`SELECT * FROM "${schema}".guest_venue_directory()`),
      ).rejects.toThrow(/permission denied/)
    } finally {
      await client.end()
    }
  })
})

describe('Лимит вступлений', () => {
  it(`${String(JOIN_LIMIT)} НОВЫХ УЧАСТИЙ ЗА ДЕСЯТЬ МИНУТ — СЛЕДУЮЩЕЕ ВСТУПЛЕНИЕ 429`, async () => {
    const busy = await createGuest()
    const tenants = await Promise.all(
      Array.from({ length: JOIN_LIMIT }, () => createTenant(prisma)),
    )
    await prisma.membership.createMany({
      data: tenants.map((tenantId) => ({ guestId: busy, tenantId, source: 'CATALOG' as const })),
    })

    const response = await join(busy, neighbourId).expect(429)
    expect(response.body).toMatchObject({ error: { code: 'RATE_LIMITED' } })
    expect(await prisma.membership.count({ where: { guestId: busy, tenantId: neighbourId } })).toBe(
      0,
    )

    // Своё заведение из списка — «уже участник», а не отказ по лимиту.
    await prisma.membership.create({
      data: { guestId: busy, tenantId: listedId, source: 'ORGANIC' },
    })
    const own = await join(busy, listedId).expect(200)
    expect(own.body).toMatchObject({ joined: false })
  })
})
