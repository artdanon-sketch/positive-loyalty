import { randomInt, randomUUID } from 'node:crypto'
import type { Server } from 'node:http'

import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { GuestVenueDirectory, GuestWallet, parseProgramConfig } from '@positive/contracts'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from '../../src/app.module'
import { signAccessToken, signGuestToken } from '../../src/common/tenant/access-token'
import { PrismaService } from '../../src/core/prisma.service'

import { createTenant } from './ledger-test-context'

/**
 * «Заказать» и «От соседей» в приложении гостя. docs/02, разделы 2.1, 2.4 и 5.6.10.
 *
 * Полигон: «Кафе» — гость в нём участник, включён показ в списке; «Сосед» — дарит
 * гостю подарок по партнёрству, гость в нём НЕ участник (так выдаёт условие
 * партнёрства); «Чужой» — третье заведение, чей владелец не должен задевать «Кафе».
 */

const SECRET = 'order-partner-gifts-secret-not-used-anywhere-else'

let app: INestApplication
let prisma: PrismaService
let cafeId: string
let neighbourId: string
let strangerId: string
let guestId: string

const server = (): Server => app.getHttpServer() as Server
const staff = (tenantId: string, role: string): string =>
  `Bearer ${signAccessToken({ tenantId, actorId: null, role }, SECRET)}`
const guest = (id: string): string => `Bearer ${signGuestToken({ guestId: id }, SECRET)}`

const putOrderLink = (tenantId: string, role: string, body: unknown) =>
  request(server())
    .put('/v1/admin/settings/program/ordering')
    .set('Authorization', staff(tenantId, role))
    .send(body as object)

const getOrderLink = (tenantId: string) =>
  request(server())
    .get('/v1/admin/settings/program/ordering')
    .set('Authorization', staff(tenantId, 'OWNER'))

const wallet = (path: string) =>
  request(server()).get(path).set('Authorization', guest(guestId)).expect(200)

const settingsOf = async (tenantId: string): Promise<Record<string, unknown>> => {
  const row = await prisma.forTenant(tenantId, async (tx) =>
    tx.tenant.findFirst({ where: { id: tenantId }, select: { settings: true } }),
  )
  return (row?.settings ?? {}) as Record<string, unknown>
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

  cafeId = await createTenant(prisma)
  neighbourId = await createTenant(prisma)
  strangerId = await createTenant(prisma)

  // В «Кафе» уже лежат чужие ключи: сохранение адреса не должно их стереть.
  await prisma.tenant.update({
    where: { id: cafeId },
    data: {
      settings: {
        baseEarnRate: 4,
        directory: { listed: true },
        // Приветственные за первую покупку: гость ещё не покупал — карта их обещает.
        welcomeBonus: { enabled: true, amount: 5_000, trigger: 'ON_FIRST_PURCHASE' },
      },
    },
  })
  await prisma.tenant.update({
    where: { id: strangerId },
    data: { settings: { directory: { listed: true } } },
  })

  const created = await prisma.guest.create({
    data: { phoneE164: `+66${String(randomInt(100_000_000, 999_999_999))}`, locale: 'ru' },
    select: { id: true },
  })
  guestId = created.id
  await prisma.membership.create({ data: { guestId, tenantId: cafeId, source: 'ORGANIC' } })

  // Подарок «Соседа» по партнёрству: акция PARTNER, код у «Соседа», участия там нет —
  // ровно так выдаёт его PartnershipTriggerService.
  const offer = await prisma.forTenant(neighbourId, async (tx) =>
    tx.offer.create({
      data: {
        tenantId: neighbourId,
        type: 'NETWORK_VOUCHER',
        status: 'LIVE',
        audience: {},
        schedule: {},
        limits: {},
        reward: {},
        visibility: 'PARTNER',
        i18n: { title: { ru: 'Массаж стоп в подарок' }, howTo: { ru: ['Покажите код'] } },
      },
      select: { id: true },
    }),
  )
  await prisma.forTenant(neighbourId, async (tx) =>
    tx.offerGrant.create({
      data: {
        offerId: offer.id,
        tenantId: neighbourId,
        guestId,
        code: `NB${randomUUID().slice(0, 8).toUpperCase()}`,
        nonce: randomUUID(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    }),
  )
}, 60_000)

afterAll(async () => {
  await app.close()
})

describe('адрес «Заказать» в настройках', () => {
  it('без адреса — null; владелец задаёт https-адрес, он ложится в прежний ключ ordering', async () => {
    expect((await getOrderLink(cafeId).expect(200)).body).toEqual({ url: null })

    const saved = await putOrderLink(cafeId, 'OWNER', { url: ' https://kefir.asia/menu ' }).expect(
      200,
    )
    expect(saved.body).toEqual({ url: 'https://kefir.asia/menu' })

    const settings = await settingsOf(cafeId)
    expect(settings['ordering']).toEqual({ mode: 'EXTERNAL_LINK', url: 'https://kefir.asia/menu' })
    // Соседние ключи целы, и конфиг читается кассой.
    expect(settings['baseEarnRate']).toBe(4)
    expect(parseProgramConfig(settings).ordering.mode).toBe('EXTERNAL_LINK')

    const audit = await prisma.forTenant(cafeId, async (tx) =>
      tx.auditLog.findFirst({
        where: { tenantId: cafeId, action: 'PROGRAM_CONFIG_CHANGED' },
        orderBy: { occurredAt: 'desc' },
        select: { newValue: true },
      }),
    )
    expect(audit?.newValue).toEqual({ url: 'https://kefir.asia/menu' })
  })

  it.each([
    ['http', 'http://kefir.asia'],
    ['javascript', 'javascript:alert(1)'],
    ['голый IP', 'https://192.168.1.1/'],
    ['логин в адресе', 'https://kefir.asia@evil.example/'],
    ['не адрес', 'kefir.asia'],
  ])('отказ 400: %s', async (_name, url) => {
    const response = await putOrderLink(cafeId, 'OWNER', { url }).expect(400)
    expect((response.body as { error: { code: string } }).error.code).toBe('VALIDATION_FAILED')
  })

  it('лишнее поле — 400 (strict), менеджер — 403', async () => {
    await putOrderLink(cafeId, 'OWNER', { url: null, mode: 'BUILTIN' }).expect(400)
    await putOrderLink(cafeId, 'MANAGER', { url: 'https://evil.example' }).expect(403)
    expect((await getOrderLink(cafeId).expect(200)).body).toEqual({
      url: 'https://kefir.asia/menu',
    })
  })

  it('кросс-тенант: владелец «Чужого» меняет только своё заведение', async () => {
    await putOrderLink(strangerId, 'OWNER', { url: 'https://stranger.example' }).expect(200)

    expect((await getOrderLink(cafeId).expect(200)).body).toEqual({
      url: 'https://kefir.asia/menu',
    })
    expect((await getOrderLink(strangerId).expect(200)).body).toEqual({
      url: 'https://stranger.example',
    })
  })
})

describe('приложение гостя', () => {
  it('кошелёк с detail=1 — адрес у заведения и пометка подарка соседа с его названием', async () => {
    const body = GuestWallet.parse((await wallet('/v1/guest/wallet?detail=1')).body)

    const cafe = body.memberships.find((item) => item.tenantId === cafeId)
    expect(cafe?.orderUrl).toBe('https://kefir.asia/menu')
    // Своего бота у «Кафе» нет — карта сразу пишет «Пока недоступно».
    expect(cafe?.venueBot).toBe(false)
    // detail=1 обещания не знает: его строгая схема у APK 141; оно — только с detail=2.
    expect(cafe !== undefined && 'welcomePending' in cafe).toBe(false)
    const level2 = GuestWallet.parse((await wallet('/v1/guest/wallet?detail=2')).body)
    // Покупок не было — «฿50 начислим после первой покупки» (владелец 15.12.2026).
    expect(level2.memberships.find((item) => item.tenantId === cafeId)?.welcomePending).toEqual({
      amount: 5_000,
      trigger: 'ON_FIRST_PURCHASE',
    })

    // Подарок лежит в заведении, где гость НЕ участник: прежде кошелёк падал 500.
    const gift = body.vouchers.find((item) => item.tenantId === neighbourId)
    expect(gift?.partner).toBe(true)
    const neighbour = await prisma.tenant.findUniqueOrThrow({
      where: { id: neighbourId },
      select: { brandName: true },
    })
    expect(gift?.venue).toBe(neighbour.brandName)
  })

  it('кошелёк без detail — прежний ответ: новых полей нет (строгая схема старых сборок)', async () => {
    const body = (await wallet('/v1/guest/wallet')).body as {
      memberships: Record<string, unknown>[]
      vouchers: Record<string, unknown>[]
    }

    expect(
      body.memberships.every(
        (item) => !('orderUrl' in item) && !('venueBot' in item) && !('welcomePending' in item),
      ),
    ).toBe(true)
    expect(body.vouchers.length).toBeGreaterThan(0)
    expect(body.vouchers.every((item) => !('partner' in item))).toBe(true)
  })

  it('список «Заведения»: адрес только с detail=1, а убранный адрес пропадает', async () => {
    const detailed = GuestVenueDirectory.parse((await wallet('/v1/guest/venues?detail=1')).body)
    expect(detailed.items.find((item) => item.tenantId === cafeId)?.orderUrl).toBe(
      'https://kefir.asia/menu',
    )

    const plain = (await wallet('/v1/guest/venues')).body as { items: Record<string, unknown>[] }
    expect(plain.items.every((item) => !('orderUrl' in item))).toBe(true)

    await putOrderLink(cafeId, 'OWNER', { url: null }).expect(200)
    expect((await settingsOf(cafeId))['ordering']).toEqual({ mode: 'OFF' })

    const after = GuestVenueDirectory.parse((await wallet('/v1/guest/venues?detail=1')).body)
    expect(after.items.find((item) => item.tenantId === cafeId)?.orderUrl).toBeNull()
  })

  it('адрес, записанный в обход экрана (http), гостю не уходит', async () => {
    await prisma.tenant.update({
      where: { id: strangerId },
      data: {
        settings: {
          directory: { listed: true },
          ordering: { mode: 'EXTERNAL_LINK', url: 'http://stranger.example' },
        },
      },
    })

    const list = GuestVenueDirectory.parse((await wallet('/v1/guest/venues?detail=1')).body)
    expect(list.items.find((item) => item.tenantId === strangerId)?.orderUrl).toBeNull()
  })
})
